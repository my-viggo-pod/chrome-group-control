import React, { useCallback, useEffect, useRef, useState } from 'react'
import type {
  ClientMetaResponse,
  NodeRuntimeMeta,
  NodeWithMeta,
  PreviewConfig,
} from '../shared/types.js'

async function postJson<T>(url: string, body: unknown, keepalive = false): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    keepalive,
  })
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(errBody.error ?? `Request failed (${res.status})`)
  }
  return (await res.json()) as T
}

function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, '')
}

/**
 * Compute the actual rendered content rectangle inside an `object-fit: contain` box
 * so normalized `(nx, ny)` coordinates stay accurate for non-16:9 screens.
 */
function computeContainedImageRect(
  containerRect: DOMRect,
  contentWidth: number,
  contentHeight: number,
): { left: number; top: number; width: number; height: number } {
  if (contentWidth <= 0 || contentHeight <= 0 || containerRect.width <= 0 || containerRect.height <= 0) {
    return {
      left: containerRect.left,
      top: containerRect.top,
      width: containerRect.width,
      height: containerRect.height,
    }
  }
  const containerRatio = containerRect.width / containerRect.height
  const contentRatio = contentWidth / contentHeight

  if (contentRatio > containerRatio) {
    const renderedHeight = containerRect.width / contentRatio
    const offsetY = (containerRect.height - renderedHeight) / 2
    return {
      left: containerRect.left,
      top: containerRect.top + offsetY,
      width: containerRect.width,
      height: renderedHeight,
    }
  }
  const renderedWidth = containerRect.height * contentRatio
  const offsetX = (containerRect.width - renderedWidth) / 2
  return {
    left: containerRect.left + offsetX,
    top: containerRect.top,
    width: renderedWidth,
    height: containerRect.height,
  }
}

/**
 * Zero-Stream Default Preview Wall:
 * - Renders lightweight status cards + post-action static WebP snapshots (0 live video streams).
 * - Wakes a single node's direct Glass QUIC/WebTransport stream strictly when clicking "实时接管".
 */
const MACOS_HEADER_CSS = `
html[data-platform="darwin"] [data-cgc-wall] .cgc-wall-header {
  -webkit-app-region: drag;
  app-region: drag;
  min-height: 52px;
  padding-left: 88px;
  -webkit-user-select: none;
  user-select: none;
}
[data-cgc-wall] .cgc-wall-controls,
[data-cgc-wall] .cgc-wall-controls button,
[data-cgc-wall] .cgc-wall-controls input,
[data-cgc-wall] .cgc-wall-controls label,
[data-cgc-wall] .cgc-wall-controls select,
[data-cgc-wall] .cgc-wall-controls a {
  -webkit-app-region: no-drag;
  app-region: no-drag;
  -webkit-user-select: auto;
  user-select: auto;
}
`

export function GroupControlWall() {
  const [nodes, setNodes] = useState<NodeWithMeta[]>([])
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [broadcastMode, setBroadcastMode] = useState(false)
  const [broadcastRequireApproval, setBroadcastRequireApproval] = useState(true)
  const [previewCfg, setPreviewCfg] = useState<PreviewConfig | null>(null)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [busyNodeId, setBusyNodeId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const focusedIdRef = useRef<string | null>(null)
  focusedIdRef.current = focusedId

  const refreshMeta = useCallback(async () => {
    try {
      const res = await fetch('/api/cgc/meta')
      const data = (await res.json()) as ClientMetaResponse
      const list = data.nodes ?? []
      setNodes(list)
      setBroadcastRequireApproval(Boolean(data.broadcastRequireApproval))
      setPreviewCfg(data.preview ?? null)
      setSelectedIds((prev) => (prev.length === 0 ? list.map((n) => n.id) : prev))
    } catch {
      setNodes([])
    }
  }, [])

  useEffect(() => {
    void refreshMeta()
  }, [refreshMeta])

  const releaseLive = useCallback(async (nodeId: string, keepalive = false) => {
    await postJson<{ state: NodeRuntimeMeta }>('/api/cgc/live/release', { nodeId }, keepalive).catch(
      () => undefined,
    )
  }, [])

  const releaseLiveOnUnload = useCallback((nodeId: string) => {
    const payload = JSON.stringify({ nodeId })
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([payload], { type: 'application/json' })
      navigator.sendBeacon('/api/cgc/live/release', blob)
      return
    }
    void releaseLive(nodeId, true)
  }, [releaseLive])

  // Register beforeunload + unmount-only cleanup without double-firing on node switches
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (focusedIdRef.current) {
        releaseLiveOnUnload(focusedIdRef.current)
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
      if (focusedIdRef.current) {
        void releaseLive(focusedIdRef.current, true)
      }
    }
  }, [releaseLive, releaseLiveOnUnload])

  const updateNodeState = (nodeId: string, nextState: NodeRuntimeMeta) => {
    setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, state: nextState } : n)))
  }

  const withBusyNode = async (nodeId: string, task: () => Promise<void>) => {
    setBusyNodeId(nodeId)
    setNotice(null)
    try {
      await task()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyNodeId(null)
    }
  }

  const handleToggleTakeover = async (nodeId: string) => {
    if (focusedId === nodeId) {
      await withBusyNode(nodeId, async () => {
        await releaseLive(nodeId)
        setFocusedId(null)
        await refreshMeta()
      })
      return
    }

    await withBusyNode(nodeId, async () => {
      if (focusedId) {
        await releaseLive(focusedId)
        setFocusedId(null)
      }
      const data = await postJson<{ state: NodeRuntimeMeta }>('/api/cgc/live/wake', { nodeId })
      updateNodeState(nodeId, data.state)
      setFocusedId(nodeId)
    })
  }

  const handleRefreshSnapshot = async (nodeId: string) => {
    await withBusyNode(nodeId, async () => {
      const data = await postJson<{ state: NodeRuntimeMeta }>('/api/cgc/snapshot', { nodeId })
      updateNodeState(nodeId, data.state)
    })
  }

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  const handleSnapshotClick = async (e: React.MouseEvent<HTMLDivElement>, node: NodeWithMeta) => {
    const containerRect = e.currentTarget.getBoundingClientRect()
    const imgEl = e.currentTarget.querySelector('img')
    const contentW = imgEl?.naturalWidth || node.width
    const contentH = imgEl?.naturalHeight || node.height
    const imageRect = computeContainedImageRect(containerRect, contentW, contentH)

    // Ignore clicks in letterbox padding outside the rendered image content
    if (
      e.clientX < imageRect.left ||
      e.clientX > imageRect.left + imageRect.width ||
      e.clientY < imageRect.top ||
      e.clientY > imageRect.top + imageRect.height
    ) {
      return
    }

    const nx = (e.clientX - imageRect.left) / imageRect.width
    const ny = (e.clientY - imageRect.top) / imageRect.height
    const targets = broadcastMode ? selectedIds : [node.id]
    if (targets.length === 0) return

    let approved = false
    if (targets.length > 1 && broadcastRequireApproval) {
      const confirmed = window.confirm(
        `确认向 ${targets.length} 台 Linux Chrome 节点并发广播点击 (${nx.toFixed(3)}, ${ny.toFixed(3)})？`,
      )
      if (!confirmed) return
      approved = true
    }

    setNotice(null)
    try {
      await postJson('/api/cgc/broadcast', {
        nodeIds: targets,
        approved,
        action: {
          type: 'click',
          target: { nx, ny },
          button: 'left',
        },
      })
      await refreshMeta()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }

  const focusedNode = focusedId ? nodes.find((n) => n.id === focusedId) ?? null : null
  const modeLabel = focusedNode
    ? '按需实时流: 1 路活跃'
    : previewCfg?.defaultMode === 'live'
      ? '实时模式'
      : '零视频流模式'

  return (
    <div
      data-cgc-wall
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        padding: 12,
        gap: 12,
        boxSizing: 'border-box',
      }}
    >
      <style data-plugin="chrome-group-control" data-plugin-css="macos-header">
        {MACOS_HEADER_CSS}
      </style>
      <header
        data-window-drag
        className="cgc-wall-header"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 12,
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <strong>
            Chrome Group Control · {nodes.length} Nodes ({modeLabel})
          </strong>
          {!focusedNode && (
            <div
              data-window-drag-controls
              className="cgc-wall-controls"
              style={{ display: 'flex', gap: 6, alignItems: 'center' }}
            >
              <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={broadcastMode}
                  onChange={(e) => setBroadcastMode(e.target.checked)}
                />
                群控广播模式（已选 {selectedIds.length} 台
                {broadcastRequireApproval ? ' · 需二次确认' : ''}）
              </label>
            </div>
          )}
        </div>

        <div
          data-window-drag-controls
          className="cgc-wall-controls"
          style={{ display: 'flex', gap: 8, alignItems: 'center' }}
        >
          {!focusedNode && <button onClick={() => void refreshMeta()}>刷新全部状态</button>}
          {focusedNode && (
            <button onClick={() => void handleToggleTakeover(focusedNode.id)}>
              退出接管并释放实时流
            </button>
          )}
        </div>
      </header>

      {notice && (
        <div
          role="alert"
          style={{
            padding: '6px 10px',
            fontSize: 12,
            borderRadius: 6,
            background: '#3f1d1d',
            color: '#fecaca',
          }}
        >
          {notice}
        </div>
      )}

      {focusedNode ? (
        /* On-demand direct QUIC/WebTransport/WebRTC live takeover view (single active stream) */
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            border: '1px solid #3b82f6',
            borderRadius: 8,
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              padding: '6px 10px',
              fontSize: 12,
              display: 'flex',
              justifyContent: 'space-between',
            }}
          >
            <span>
              LIVE · {focusedNode.label} ({focusedNode.tailscaleHost}) · {focusedNode.width}x
              {focusedNode.height}
            </span>
            <span>直连 Glass QUIC/WebTransport</span>
          </div>
          <iframe
            title={`live-${focusedNode.label}`}
            src={`${normalizeBaseUrl(focusedNode.glassUrl)}/?embed=1&readonly=0`}
            style={{ width: '100%', flex: 1, border: 0, background: '#000' }}
            allow="autoplay; fullscreen"
          />
        </div>
      ) : (
        /* Default zero-stream wall: lightweight status cards + post-action static WebP snapshots */
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
            gap: 10,
            flex: 1,
            overflowY: 'auto',
          }}
        >
          {nodes.map((node) => (
            <div
              key={node.id}
              style={{
                border: selectedIds.includes(node.id) ? '1px solid #3b82f6' : '1px solid #333',
                borderRadius: 8,
                overflow: 'hidden',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '6px 8px',
                  fontSize: 12,
                  gap: 6,
                }}
              >
                <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(node.id)}
                    onChange={() => toggleSelect(node.id)}
                  />
                  <span>
                    {node.label} [{node.state.status}]
                  </span>
                </label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    disabled={busyNodeId === node.id}
                    onClick={() => void handleRefreshSnapshot(node.id)}
                  >
                    快照
                  </button>
                  <button
                    disabled={busyNodeId === node.id}
                    onClick={() => void handleToggleTakeover(node.id)}
                  >
                    实时接管
                  </button>
                </div>
              </div>

              <div
                onClick={(e) => void handleSnapshotClick(e, node)}
                title="点击静态快照可直接按归一化坐标下发 uinput 点击（零视频流）"
                style={{
                  position: 'relative',
                  aspectRatio: '16 / 9',
                  background: '#111',
                  cursor: 'crosshair',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#888',
                  fontSize: 12,
                }}
              >
                {node.state.snapshotUrl ? (
                  <img
                    src={node.state.snapshotUrl}
                    alt={`${node.label} snapshot`}
                    style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                  />
                ) : (
                  <span>零视频流待机 · 点击「快照」或「实时接管」</span>
                )}
              </div>

              <div
                style={{
                  padding: '4px 8px',
                  fontSize: 11,
                  color: '#888',
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <span>
                  {node.group} · {node.width}x{node.height}
                </span>
                <span>
                  {node.state.lastSnapshotAt
                    ? `快照: ${node.state.lastSnapshotAt.slice(11, 19)}`
                    : '未抓拍'}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
