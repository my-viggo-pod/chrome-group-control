import {
  DEFAULT_HUMAN_INPUT,
  generateBezierPath,
  randomKeyHoldMs,
  scaleNormalizedPoint,
} from './human-input.js'
import { MCP_TOOLS, type ToolInvoker } from './mcp-tools.js'
import type {
  HumanInputOptions,
  LinuxNode,
  ModifierKey,
  NodeDispatchResult,
  NormalizedInputAction,
} from '../shared/types.js'

export const DEFAULT_DISPATCH_TIMEOUT_MS = 30_000

export class ApprovalRequiredError extends Error {
  readonly code = 'BROADCAST_APPROVAL_REQUIRED'

  constructor(nodeCount: number) {
    super(
      `Broadcast input across ${nodeCount} nodes requires explicit approval (broadcastRequireApproval=true).`,
    )
    this.name = 'ApprovalRequiredError'
  }
}

export interface DispatchInputOptions {
  approved?: boolean
  timeoutMs?: number
  signal?: AbortSignal
}

function withTimeoutAndAbort<T>(
  work: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new Error('Input dispatch aborted'))
  }

  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error(`Input dispatch timed out after ${timeoutMs}ms`))
    }, timeoutMs)

    const onAbort = () => {
      cleanup()
      reject(new Error('Input dispatch aborted'))
    }

    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }

    signal?.addEventListener('abort', onAbort, { once: true })

    work.then(
      (value) => {
        cleanup()
        resolve(value)
      },
      (err) => {
        cleanup()
        reject(err)
      },
    )
  })
}

/**
 * Dispatches human-like `/dev/uinput` hardware input to Linux nodes via `glass mcp`,
 * enforcing broadcast approval gating and guaranteed `finally` modifier key release.
 */
export class InputDispatcher {
  constructor(
    private readonly tools: ToolInvoker,
    private readonly humanInput: HumanInputOptions,
    private readonly broadcastRequireApproval: boolean,
  ) {}

  async dispatch(
    targets: LinuxNode[],
    action: NormalizedInputAction,
    options: DispatchInputOptions = {},
    hooks: {
      onStart?: (node: LinuxNode) => void
      onComplete?: (node: LinuxNode) => Promise<string | undefined>
      onError?: (node: LinuxNode, message: string) => void
    } = {},
  ): Promise<NodeDispatchResult[]> {
    if (targets.length > 1 && this.broadcastRequireApproval && !options.approved) {
      throw new ApprovalRequiredError(targets.length)
    }

    const inputOpts = { ...DEFAULT_HUMAN_INPUT, ...this.humanInput }
    const timeoutMs = options.timeoutMs ?? DEFAULT_DISPATCH_TIMEOUT_MS

    return Promise.all(
      targets.map(async (node): Promise<NodeDispatchResult> => {
        const activeModifiers: ModifierKey[] =
          action.type === 'key' || action.type === 'hotkey' ? (action.modifiers ?? []) : []
        let modifiersEngaged = false
        let pixelTarget: { x: number; y: number } | undefined

        hooks.onStart?.(node)

        try {
          await withTimeoutAndAbort(
            (async () => {
              if (
                (action.type === 'click' ||
                  action.type === 'move' ||
                  action.type === 'scroll') &&
                action.target
              ) {
                pixelTarget = scaleNormalizedPoint(
                  action.target.nx,
                  action.target.ny,
                  node.width,
                  node.height,
                )
                const start = scaleNormalizedPoint(
                  action.from?.nx ?? 0.5,
                  action.from?.ny ?? 0.5,
                  node.width,
                  node.height,
                )
                const path = generateBezierPath(start, pixelTarget, inputOpts)
                for (const pt of path) {
                  if (options.signal?.aborted) throw new Error('Input dispatch aborted')
                  await this.tools.invoke(MCP_TOOLS.GLASS_POINTER_MOVE, {
                    host: node.tailscaleHost,
                    x: pt.x,
                    y: pt.y,
                  })
                }
              }

              switch (action.type) {
                case 'click': {
                  const pt =
                    pixelTarget ??
                    scaleNormalizedPoint(
                      action.target.nx,
                      action.target.ny,
                      node.width,
                      node.height,
                    )
                  pixelTarget = pt
                  await this.tools.invoke(MCP_TOOLS.GLASS_POINTER_CLICK, {
                    host: node.tailscaleHost,
                    x: pt.x,
                    y: pt.y,
                    button: action.button ?? 'left',
                    holdMs: randomKeyHoldMs(inputOpts),
                  })
                  break
                }
                case 'move':
                  break
                case 'type':
                  await this.tools.invoke(MCP_TOOLS.GLASS_KEYBOARD_TYPE, {
                    host: node.tailscaleHost,
                    text: action.text,
                    keyHoldMs: randomKeyHoldMs(inputOpts),
                  })
                  break
                case 'key':
                case 'hotkey':
                  if (activeModifiers.length > 0) modifiersEngaged = true
                  await this.tools.invoke(MCP_TOOLS.GLASS_KEYBOARD_KEY, {
                    host: node.tailscaleHost,
                    key: action.key,
                    modifiers: activeModifiers,
                    holdMs: randomKeyHoldMs(inputOpts),
                  })
                  break
                case 'scroll':
                  await this.tools.invoke(MCP_TOOLS.GLASS_POINTER_SCROLL, {
                    host: node.tailscaleHost,
                    deltaY: action.deltaY ?? 120,
                  })
                  break
              }
            })(),
            timeoutMs,
            options.signal,
          )

          const snapshotAt = await hooks.onComplete?.(node)
          return { nodeId: node.id, ok: true, pixelTarget, snapshotAt }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          hooks.onError?.(node, message)
          return { nodeId: node.id, ok: false, pixelTarget, error: message }
        } finally {
          // Always guarantee explicit key_up for engaged modifiers on completion, error, timeout, or cancel
          if (modifiersEngaged && activeModifiers.length > 0) {
            await this.releaseModifiersSafely(node.tailscaleHost, activeModifiers)
          }
        }
      }),
    )
  }

  private async releaseModifiersSafely(
    tailscaleHost: string,
    modifiers: ModifierKey[],
  ): Promise<void> {
    await Promise.allSettled(
      modifiers.map((key) =>
        this.tools.invoke(MCP_TOOLS.GLASS_KEYBOARD_KEY_UP, {
          host: tailscaleHost,
          key,
        }),
      ),
    )
  }
}
