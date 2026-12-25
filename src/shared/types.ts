import type { z } from 'zod'
import type {
  AnsibleBatchRequest,
  BroadcastRequest,
  ModifierKey,
  NormalizedInputAction,
  NormalizedPoint,
} from './schemas.js'

export type {
  AnsibleBatchRequest,
  BroadcastRequest,
  ModifierKey,
  NormalizedInputAction,
  NormalizedPoint,
}

export type PreviewMode = 'zero-stream' | 'live'

export interface PreviewConfig {
  defaultMode: PreviewMode
  snapshotFormat: 'webp' | 'png'
  snapshotQuality: number
  autoSnapshotAfterAction: boolean
  liveIdleTimeoutSec: number
}

export interface LinuxNode {
  id: string
  label: string
  tailscaleHost: string
  glassUrl: string
  width: number
  height: number
  group: string
  ansibleUser?: string
}

/**
 * Lightweight control-plane runtime metadata for a Linux node.
 * Deliberately excludes raw base64 snapshot payloads so `/api/cgc/meta`
 * stays strictly lightweight JSON.
 */
export interface NodeRuntimeMeta {
  nodeId: string
  status: 'idle' | 'acting' | 'live' | 'error'
  liveStreamActive: boolean
  liveWokenAt?: string
  lastSnapshotAt?: string
  snapshotVersion: number
  snapshotUrl?: string
  lastError?: string
}

export interface NodeSnapshotPayload {
  nodeId: string
  format: 'webp' | 'png'
  capturedAt: string
  version: number
  directUrl?: string
  bytes?: Uint8Array
}

export interface NodeWithMeta extends LinuxNode {
  state: NodeRuntimeMeta
}

export interface ClientMetaResponse {
  nodes: NodeWithMeta[]
  maxActiveDecoders: number
  broadcastRequireApproval: boolean
  preview: PreviewConfig
  lastInventorySyncAt?: string
  lastInventorySyncError?: string
}

export interface HumanInputOptions {
  bezierSteps: number
  jitterPx: number
  keyHoldMinMs: number
  keyHoldMaxMs: number
}

export interface ChromeGroupControlConfig {
  tailscaleTag: string
  maxActiveDecoders: number
  broadcastRequireApproval: boolean
  preview?: Partial<PreviewConfig>
  humanInput: HumanInputOptions
  nodes: LinuxNode[]
}

export type InputActionType = NormalizedInputAction['type']

export interface NodeDispatchResult {
  nodeId: string
  ok: boolean
  error?: string
  pixelTarget?: { x: number; y: number }
  snapshotAt?: string
}

export interface AnsibleHostResult {
  host: string
  ok: boolean
  changed?: boolean
  stdout?: string
  error?: string
}

export interface AnsibleBatchResult {
  ok: boolean
  checkMode: boolean
  hosts: AnsibleHostResult[]
  raw?: unknown
}

export interface DshToolDefinition<TInput = unknown> {
  name: string
  description: string
  inputSchema: z.ZodType<TInput>
  execute: (input: TInput) => Promise<unknown>
}

export interface DshToolService {
  invoke(toolName: string, args: Record<string, unknown>): Promise<unknown>
  register<TInput>(def: DshToolDefinition<TInput>): void
}

export type RouteHandler = (req: Request) => unknown | Promise<unknown>

export interface DshWebServer {
  route(path: string, handler: RouteHandler): void
}

export interface CordisHostContext {
  tools: DshToolService
  webServer: DshWebServer
  chromeGroupControl?: unknown
  on?: (event: 'dispose', listener: () => void) => void
}

export interface DshSidebarSlotOptions {
  name: 'sidebar.panellist'
  id: string
  label: string
  order?: number
}

export interface DshMainSlotOptions {
  name: 'main'
  key: string
}

export type DshSlotOptions = DshSidebarSlotOptions | DshMainSlotOptions

export interface CordisClientContext {
  slots: {
    inject?(slotName: string, callback: () => void): void
    register(options: DshSlotOptions, component: unknown): void
  }
}
