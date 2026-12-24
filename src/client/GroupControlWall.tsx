import React, { useEffect, useMemo, useState } from 'react'
import type { LinuxNode } from '../shared/types.js'

interface MetaResponse {
  nodes: LinuxNode[]
  maxActiveDecoders: number
  broadcastRequireApproval: boolean
}

export function GroupControlWall() {
  const [nodes, setNodes] = useState<LinuxNode[]>([])
  const [maxDecoders, setMaxDecoders] = useState(16)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [broadcastMode, setBroadcastMode] = useState(false)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [page, setPage] = useState(0)

  useEffect(() => {
    fetch('/api/cgc/meta')
      .then((r) => r.json())
      .then((data: MetaResponse) => {
        const list = data.nodes ?? []
        setNodes(list)
        setMaxDecoders(data.maxActiveDecoders ?? 16)
        setSelectedIds(list.map((n) => n.id))
      })
      .catch(() => {
        setNodes([])
      })
  }, [])

  const visibleNodes = useMemo(() => {
    if (focusedId) return nodes.filter((n) => n.id === focusedId)
    const start = page * maxDecoders
    return nodes.slice(start, start + maxDecoders)
  }, [nodes, focusedId, page, maxDecoders])

  const totalPages = Math.max(1, Math.ceil(nodes.length / maxDecoders))

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  const handleTileClick = async (e: React.MouseEvent<HTMLDivElement>, node: LinuxNode) => {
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
  }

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
          <strong>Chrome Group Control · {nodes.length} Linux Nodes</strong>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={broadcastMode}
              onChange={(e) => setBroadcastMode(e.target.checked)}
            />
            群控广播模式（已选 {selectedIds.length} 台）
          </label>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {!focusedId && totalPages > 1 && (
            <>
              <button disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
                上一页
              </button>
              <span style={{ fontSize: 12 }}>
                {page + 1} / {totalPages}
              </span>
              <button
                disabled={page + 1 >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              >
                下一页
              </button>
            </>
          )}
          {focusedId && <button onClick={() => setFocusedId(null)}>返回多屏墙</button>}
        </div>
      </header>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: focusedId ? '1fr' : 'repeat(auto-fill, minmax(320px, 1fr))',
          gap: 10,
          flex: 1,
          overflowY: 'auto',
        }}
      >
        {visibleNodes.map((node) => (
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
              }}
            >
              <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={selectedIds.includes(node.id)}
                  onChange={() => toggleSelect(node.id)}
                />
                <span>
                  {node.label} ({node.width}x{node.height})
                </span>
              </label>
              <button onClick={() => setFocusedId(focusedId === node.id ? null : node.id)}>
                {focusedId === node.id ? '退出接管' : '单机接管'}
              </button>
            </div>

            {/* Direct QUIC/WebTransport/WebRTC stream from node's Glass endpoint */}
            <div
              onClick={(e) => handleTileClick(e, node)}
              style={{
                position: 'relative',
                aspectRatio: '16 / 9',
                background: '#000',
                cursor: 'crosshair',
              }}
            >
              <iframe
                title={node.label}
                src={`${node.glassUrl}/?embed=1&readonly=${broadcastMode ? 1 : 0}`}
                style={{
                  width: '100%',
                  height: '100%',
                  border: 0,
                  pointerEvents: broadcastMode ? 'none' : 'auto',
                }}
                allow="autoplay; fullscreen"
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
