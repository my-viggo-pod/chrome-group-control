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
  NormalizedInputAction,
} from '../shared/types.js'

export interface ToolInvoker {
  invoke(toolName: string, args: Record<string, unknown>): Promise<unknown>
}

/**
 * Core orchestration service mounted as `ctx.chromeGroupControl`.
 * Bridges DSH Cordis tools/RPC to `glass mcp` (`/dev/uinput`) and `ansible-flow-mcp`.
 */
export class ChromeGroupControlService {
  constructor(
    private readonly config: ChromeGroupControlConfig,
    private readonly tools: ToolInvoker,
  ) {}

  listNodes(group?: string): LinuxNode[] {
    if (!group) return [...this.config.nodes]
    return this.config.nodes.filter((n) => n.group === group)
  }

  getClientMeta() {
    return {
      nodes: this.config.nodes,
      maxActiveDecoders: this.config.maxActiveDecoders,
      broadcastRequireApproval: this.config.broadcastRequireApproval,
    }
  }

  /**
   * Fan out a normalized hardware input action to one or N Linux nodes via `glass mcp`.
   * Guarantees modifier key release on failure/cancellation.
   */
  async dispatchInput(
    nodeIds: string[],
    action: NormalizedInputAction,
  ): Promise<NodeDispatchResult[]> {
    const targets = this.config.nodes.filter((n) => nodeIds.includes(n.id))
    const inputOpts = { ...DEFAULT_HUMAN_INPUT, ...this.config.humanInput }

    return Promise.all(
      targets.map(async (node): Promise<NodeDispatchResult> => {
        const activeModifiers = action.modifiers ?? []
        let pixelTarget: { x: number; y: number } | undefined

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

          return { nodeId: node.id, ok: true, pixelTarget }
        } catch (err) {
          if (activeModifiers.length > 0) {
            await this.releaseModifiersSafely(node.tailscaleHost, activeModifiers)
          }
          return {
            nodeId: node.id,
            ok: false,
            pixelTarget,
            error: err instanceof Error ? err.message : String(err),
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
