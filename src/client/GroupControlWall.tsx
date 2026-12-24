import React, { useCallback, useEffect, useState } from 'react'
import type { NodeRuntimeState, NodeWithState } from '../shared/types.js'

interface MetaResponse {
  nodes: NodeWithState[]
  maxActiveDecoders: number
  broadcastRequireApproval: boolean
}

/**
 * Zero-Stream Default Preview Wall:
 * - Renders lightweight status cards + post-action static WebP snapshots (0 live video streams).
 * - Wakes a single node's direct Glass QUIC/WebTransport stream strictly when clicking "实时接管".
 */
export function GroupControlWall() {
  const [nodes, setNodes] = useState<NodeWithState[]>([])
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [broadcastMode, setBroadcastMode] = useState(false)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [busyNodeId, setBusyNodeId] = useState<string | null>(null)

  const refreshMeta = useCallback(async () => {
    try {
      const res = await fetch('/api/cgc/meta')
      const data = (await res.json()) as MetaResponse
      const list = data.nodes ?? []
      setNodes(list)
      setSelectedIds((prev) => (prev.length === 0 ? list.map((n) => n.id) : prev))
    } catch {
      setNodes([])
    }
  }, [])

  useEffect(() => {
    void refreshMeta()
  }, [refreshMeta])

  const releaseLive = useCallback(async (nodeId: string) => {
    await fetch('/api/cgc/live/release', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodeId }),
    }).catch(() => undefined)
  }, [])

  // Release any active live stream if the user leaves the panel
  useEffect(() => {
    return () => {
      if (focusedId) void releaseLive(focusedId)
    }
  }, [focusedId, releaseLive])

  const updateNodeState = (nodeId: string, nextState: NodeRuntimeState) => {
    setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, state: nextState } : n)))
  }

  const handleToggleTakeover = async (nodeId: string) => {
    if (focusedId === nodeId) {
      await releaseLive(nodeId)
      setFocusedId(null)
      await refreshMeta()
      return
    }
    if (focusedId) await releaseLive(focusedId)

    setBusyNodeId(nodeId)
    try {
      const res = await fetch('/api/cgc/live/wake', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodeId }),
      })
      const data = (await res.json()) as { state: NodeRuntimeState }
      updateNodeState(nodeId, data.state)
      setFocusedId(nodeId)
    } finally {
      setBusyNodeId(null)
    }
  }

  const handleRefreshSnapshot = async (nodeId: string) => {
    setBusyNodeId(nodeId)
    try {
      const res = await fetch('/api/cgc/snapshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodeId }),
      })
      const data = (await res.json()) as { state: NodeRuntimeState }
      updateNodeState(nodeId, data.state)
    } finally {
      setBusyNodeId(null)
    }
  }

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  const handleSnapshotClick = async (e: React.MouseEvent<HTMLDivElement>, node: NodeWithState) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const nx = (e.clientX - rect.left) / rect.width
    const ny = (e.clientY - rect.top) / rect.height
    const targets = broadcastMode ? selectedIds : [node.id]
    if (targets.length === 0) return

    await fetch('/api/cgc/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nodeIds: targets,
        action: { type: 'click', nx, ny, button: 'left' },
      }),
    })
    await refreshMeta()
  }

  const focusedNode = focusedId ? nodes.find((n) => n.id === focusedId) ?? null : null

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
      <header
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
            Chrome Group Control · {nodes.length} Nodes (
            {focusedNode ? '按需实时流: 1 路活跃' : '零视频流模式'})
          </strong>
          {!focusedNode && (
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={broadcastMode}
                onChange={(e) => setBroadcastMode(e.target.checked)}
              />
              群控广播模式（已选 {selectedIds.length} 台）
            </label>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {!focusedNode && <button onClick={() => void refreshMeta()}>刷新全部状态</button>}
          {focusedNode && (
            <button onClick={() => void handleToggleTakeover(focusedNode.id)}>
              退出接管并释放实时流
            </button>
          )}
        </div>
      </header>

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
          <div style={{ padding: '6px 10px', fontSize: 12, display: 'flex', justifyContent: 'space-between' }}>
            <span>
              LIVE · {focusedNode.label} ({focusedNode.tailscaleHost}) · {focusedNode.width}x
              {focusedNode.height}
            </span>
            <span>直连 Glass QUIC/WebTransport</span>
          </div>
          <iframe
            title={`live-${focusedNode.label}`}
            src={`${focusedNode.glassUrl}/?embed=1&readonly=0`}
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
                {node.state.lastSnapshotDataUrl ? (
                  <img
                    src={node.state.lastSnapshotDataUrl}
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
                }}
              >
                <span>{node.group}</span>
                <span>
                  {node.state.lastSnapshotAt
                    ? `快照: ${node.state.lastSnapshotAt.slice(11, 19)}`
                    : `${node.width}x${node.height}`}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
