import { glassScreenshotResultSchema } from '../shared/schemas.js'
import type { LinuxNode, NodeSnapshotPayload, PreviewConfig } from '../shared/types.js'
import { MCP_TOOLS, type ToolInvoker } from './mcp-tools.js'

function decodeBase64ToBytes(input: string): Uint8Array {
  const stripped = input.includes(',') ? input.slice(input.indexOf(',') + 1) : input
  return Uint8Array.from(Buffer.from(stripped, 'base64'))
}

export interface SnapshotCaptureResult {
  capturedAt: string
  version: number
  snapshotUrl?: string
}

/**
 * Stores per-node static snapshots separately from lightweight node metadata
 * so `/api/cgc/meta` never carries inline base64 payloads.
 */
export class SnapshotStore {
  private readonly snapshots = new Map<string, NodeSnapshotPayload>()

  get(nodeId: string): NodeSnapshotPayload | undefined {
    return this.snapshots.get(nodeId)
  }

  async capture(
    node: LinuxNode,
    previewCfg: PreviewConfig,
    tools: ToolInvoker,
  ): Promise<SnapshotCaptureResult> {
    const raw = await tools.invoke(MCP_TOOLS.GLASS_SCREENSHOT, {
      host: node.tailscaleHost,
      format: previewCfg.snapshotFormat,
      quality: previewCfg.snapshotQuality,
    })

    const parsed = glassScreenshotResultSchema.parse(raw)
    const capturedAt = new Date().toISOString()
    const version = (this.snapshots.get(node.id)?.version ?? 0) + 1

    let directUrl: string | undefined
    let bytes: Uint8Array | undefined

    if (typeof parsed === 'string') {
      if (/^https?:\/\//i.test(parsed)) {
        directUrl = parsed
      } else {
        bytes = decodeBase64ToBytes(parsed)
      }
    } else if (parsed.url) {
      directUrl = parsed.url
    } else if (parsed.dataUrl) {
      bytes = decodeBase64ToBytes(parsed.dataUrl)
    } else if (parsed.base64) {
      bytes = decodeBase64ToBytes(parsed.base64)
    }

    const payload: NodeSnapshotPayload = {
      nodeId: node.id,
      format: previewCfg.snapshotFormat,
      capturedAt,
      version,
      directUrl,
      bytes,
    }
    this.snapshots.set(node.id, payload)

    const snapshotUrl =
      directUrl ??
      (bytes
        ? `/api/cgc/snapshot/image?nodeId=${encodeURIComponent(node.id)}&v=${version}`
        : undefined)

    return { capturedAt, version, snapshotUrl }
  }

  clear(): void {
    this.snapshots.clear()
  }
}
