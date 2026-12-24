import { describe, expect, it, vi } from 'vitest'
import { SnapshotStore } from '../src/host/snapshot-store.js'
import type { LinuxNode, PreviewConfig } from '../src/shared/types.js'

const node: LinuxNode = {
  id: 'linux-01',
  label: 'Node-01',
  tailscaleHost: 'linux-01.tailnet.ts.net',
  glassUrl: 'https://linux-01.tailnet.ts.net:7443',
  width: 1920,
  height: 1080,
  group: 'batch-a',
}

const previewCfg: PreviewConfig = {
  defaultMode: 'zero-stream',
  snapshotFormat: 'webp',
  snapshotQuality: 75,
  autoSnapshotAfterAction: true,
  liveIdleTimeoutSec: 300,
}

describe('SnapshotStore', () => {
  it('enforces maxSnapshotBytes cap and supports delete()', async () => {
    const store = new SnapshotStore(16)
    const oversized = Buffer.alloc(32, 0xaa).toString('base64')
    const small = Buffer.alloc(8, 0xbb).toString('base64')

    await expect(
      store.capture(node, previewCfg, { invoke: vi.fn(async () => ({ base64: oversized })) }),
    ).rejects.toThrow(/exceeds limit/)
    expect(store.get('linux-01')).toBeUndefined()

    const ok = await store.capture(node, previewCfg, {
      invoke: vi.fn(async () => ({ base64: small })),
    })
    expect(ok.version).toBe(1)
    expect(store.get('linux-01')?.bytes?.byteLength).toBe(8)

    store.delete('linux-01')
    expect(store.get('linux-01')).toBeUndefined()
  })
})
