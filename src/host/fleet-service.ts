import {
  DEFAULT_HUMAN_INPUT,
  generateBezierPath,
  randomKeyHoldMs,
  scaleNormalizedPoint,
} from './human-input.js'
import type {
  AnsibleBatchRequest,
  ChromeGroupControlConfig,
  LinuxNode,
  NodeDispatchResult,
  NodeRuntimeState,
  NodeWithState,
  NormalizedInputAction,
  PreviewConfig,
} from '../shared/types.js'

export interface ToolInvoker {
  invoke(toolName: string, args: Record<string, unknown>): Promise<unknown>
}

export const DEFAULT_PREVIEW_CONFIG: PreviewConfig = {
  defaultMode: 'zero-stream',
  snapshotFormat: 'webp',
  snapshotQuality: 75,
  autoSnapshotAfterAction: true,
  liveIdleTimeoutSec: 300,
}

/**
 * Core orchestration service mounted as `ctx.chromeGroupControl`.
 * Runs in zero-video-stream mode by default (status cards + static WebP snapshots),
 * waking a node's direct Glass QUIC/WebTransport stream strictly on demand.
 */
export class ChromeGroupControlService {
  private readonly previewCfg: PreviewConfig
  private readonly states = new Map<string, NodeRuntimeState>()
  private readonly liveTimers = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(
    private readonly config: ChromeGroupControlConfig,
    private readonly tools: ToolInvoker,
  ) {
    this.previewCfg = { ...DEFAULT_PREVIEW_CONFIG, ...config.preview }
    for (const node of config.nodes) {
      this.states.set(node.id, {
        nodeId: node.id,
        status: 'idle',
        liveStreamActive: false,
      })
    }
  }

  listNodes(group?: string): NodeWithState[] {
    const filtered = group
      ? this.config.nodes.filter((n) => n.group === group)
      : this.config.nodes
    return filtered.map((node) => ({
      ...node,
      state: this.getOrInitState(node.id),
    }))
  }

  getClientMeta() {
    return {
      nodes: this.listNodes(),
      maxActiveDecoders: this.config.maxActiveDecoders,
      broadcastRequireApproval: this.config.broadcastRequireApproval,
      preview: this.previewCfg,
    }
  }

  /**
   * Capture a single static WebP/PNG snapshot from a node without starting continuous video streaming.
   */
  async captureSnapshot(nodeId: string): Promise<NodeRuntimeState> {
    const node = this.findNodeOrThrow(nodeId)
    const state = this.getOrInitState(nodeId)
    try {
      const raw = (await this.tools.invoke('mcp__glass__screenshot', {
        host: node.tailscaleHost,
        format: this.previewCfg.snapshotFormat,
        quality: this.previewCfg.snapshotQuality,
      })) as { dataUrl?: string; base64?: string } | string

      const dataUrl =
        typeof raw === 'string'
          ? raw
          : raw?.dataUrl ??
            (raw?.base64
              ? `data:image/${this.previewCfg.snapshotFormat};base64,${raw.base64}`
              : undefined)

      state.lastSnapshotDataUrl = dataUrl
      state.lastSnapshotAt = new Date().toISOString()
      state.lastError = undefined
      if (!state.liveStreamActive) state.status = 'idle'
    } catch (err) {
      state.status = 'error'
      state.lastError = err instanceof Error ? err.message : String(err)
    }
    return { ...state }
  }

  /**
   * Wake a single node's Glass live stream on demand (enforcing single-decoder cap in zero-stream mode).
   */
  async wakeLiveStream(nodeId: string): Promise<NodeRuntimeState> {
    const node = this.findNodeOrThrow(nodeId)

    // Enforce decoder budget: release other active streams if at cap
    const activeIds = [...this.states.values()]
      .filter((s) => s.liveStreamActive && s.nodeId !== nodeId)
      .map((s) => s.nodeId)
    const cap = Math.max(1, this.config.maxActiveDecoders)
    if (activeIds.length >= cap) {
      await Promise.allSettled(activeIds.map((id) => this.releaseLiveStream(id)))
    }

    const state = this.getOrInitState(nodeId)
    state.liveStreamActive = true
    state.status = 'live'
    state.liveWokenAt = new Date().toISOString()
    state.lastError = undefined

    this.resetLiveIdleTimer(node.id)
    return { ...state }
  }

  /**
   * Release an active live stream and return the node to zero-stream state.
   */
  async releaseLiveStream(nodeId: string): Promise<NodeRuntimeState> {
    this.clearLiveIdleTimer(nodeId)
    const state = this.getOrInitState(nodeId)
    state.liveStreamActive = false
    state.liveWokenAt = undefined
    if (state.status === 'live') state.status = 'idle'
    return { ...state }
  }

  /**
   * Fan out a normalized hardware input action to one or N Linux nodes via `glass mcp`.
   * Captures a post-action static WebP snapshot when `autoSnapshotAfterAction` is enabled.
   */
  async dispatchInput(
    nodeIds: string[],
    action: NormalizedInputAction,
  ): Promise<NodeDispatchResult[]> {
    const targets = this.config.nodes.filter((n) => nodeIds.includes(n.id))
    const inputOpts = { ...DEFAULT_HUMAN_INPUT, ...this.config.humanInput }

    return Promise.all(
      targets.map(async (node): Promise<NodeDispatchResult> => {
        const state = this.getOrInitState(node.id)
        const activeModifiers = action.modifiers ?? []
        let pixelTarget: { x: number; y: number } | undefined

        if (!state.liveStreamActive) state.status = 'acting'

        try {
          if (action.nx !== undefined && action.ny !== undefined) {
            pixelTarget = scaleNormalizedPoint(action.nx, action.ny, node.width, node.height)
            const start = scaleNormalizedPoint(
              action.fromNx ?? 0.5,
              action.fromNy ?? 0.5,
              node.width,
              node.height,
            )
            const path = generateBezierPath(start, pixelTarget, inputOpts)
            for (const pt of path) {
              await this.tools.invoke('mcp__glass__pointer_move', {
                host: node.tailscaleHost,
                x: pt.x,
                y: pt.y,
              })
            }
          }

          if (action.type === 'click' && pixelTarget) {
            await this.tools.invoke('mcp__glass__pointer_click', {
              host: node.tailscaleHost,
              x: pixelTarget.x,
              y: pixelTarget.y,
              button: action.button ?? 'left',
              holdMs: randomKeyHoldMs(inputOpts),
            })
          } else if (action.type === 'type' && action.text) {
            await this.tools.invoke('mcp__glass__keyboard_type', {
              host: node.tailscaleHost,
              text: action.text,
              keyHoldMs: randomKeyHoldMs(inputOpts),
            })
          } else if ((action.type === 'key' || action.type === 'hotkey') && action.key) {
            await this.tools.invoke('mcp__glass__keyboard_key', {
              host: node.tailscaleHost,
              key: action.key,
              modifiers: activeModifiers,
              holdMs: randomKeyHoldMs(inputOpts),
            })
          } else if (action.type === 'scroll') {
            await this.tools.invoke('mcp__glass__pointer_scroll', {
              host: node.tailscaleHost,
              deltaY: action.deltaY ?? 120,
            })
          }

          let snapshotAt: string | undefined
          if (this.previewCfg.autoSnapshotAfterAction && !state.liveStreamActive) {
            const snap = await this.captureSnapshot(node.id)
            snapshotAt = snap.lastSnapshotAt
          } else if (!state.liveStreamActive) {
            state.status = 'idle'
          }

          return { nodeId: node.id, ok: true, pixelTarget, snapshotAt }
        } catch (err) {
          if (activeModifiers.length > 0) {
            await this.releaseModifiersSafely(node.tailscaleHost, activeModifiers)
          }
          state.status = 'error'
          state.lastError = err instanceof Error ? err.message : String(err)
          return {
            nodeId: node.id,
            ok: false,
            pixelTarget,
            error: state.lastError,
          }
        }
      }),
    )
  }

  /**
   * Dispatch batch Linux commands or playbooks over Tailscale SSH via `ansible-flow-mcp`.
   */
  async execAnsibleBatch(request: AnsibleBatchRequest): Promise<unknown> {
    if (request.playbook) {
      return this.tools.invoke('mcp__ansible_fleet__run_playbook', {
        playbook: request.playbook,
        limit: request.groupOrHosts,
        check_mode: request.checkMode ?? true,
      })
    }
    return this.tools.invoke('mcp__ansible_fleet__run_module', {
      hosts: request.groupOrHosts,
      module: request.module ?? 'ping',
      args: request.args ?? {},
      check_mode: request.checkMode ?? true,
    })
  }

  dispose(): void {
    for (const timer of this.liveTimers.values()) clearTimeout(timer)
    this.liveTimers.clear()
  }

  private findNodeOrThrow(nodeId: string): LinuxNode {
    const node = this.config.nodes.find((n) => n.id === nodeId)
    if (!node) throw new Error(`Unknown Linux node: ${nodeId}`)
    return node
  }

  private getOrInitState(nodeId: string): NodeRuntimeState {
    let state = this.states.get(nodeId)
    if (!state) {
      state = { nodeId, status: 'idle', liveStreamActive: false }
      this.states.set(nodeId, state)
    }
    return state
  }

  private resetLiveIdleTimer(nodeId: string): void {
    this.clearLiveIdleTimer(nodeId)
    const timeoutMs = Math.max(15, this.previewCfg.liveIdleTimeoutSec) * 1000
    const timer = setTimeout(() => {
      void this.releaseLiveStream(nodeId)
    }, timeoutMs)
    this.liveTimers.set(nodeId, timer)
  }

  private clearLiveIdleTimer(nodeId: string): void {
    const existing = this.liveTimers.get(nodeId)
    if (existing) {
      clearTimeout(existing)
      this.liveTimers.delete(nodeId)
    }
  }

  private async releaseModifiersSafely(
    tailscaleHost: string,
    modifiers: NonNullable<NormalizedInputAction['modifiers']>,
  ): Promise<void> {
    await Promise.allSettled(
      modifiers.map((key) =>
        this.tools.invoke('mcp__glass__keyboard_key_up', {
          host: tailscaleHost,
          key,
        }),
      ),
    )
  }
}
