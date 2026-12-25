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

function runWithTimeoutAndAbort<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController()
  if (externalSignal?.aborted) {
    controller.abort(externalSignal.reason ?? new Error('Input dispatch aborted'))
    return Promise.reject(new Error('Input dispatch aborted'))
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false

    const finish = (cb: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      externalSignal?.removeEventListener('abort', onExternalAbort)
      cb()
    }

    const onExternalAbort = () => {
      const err = new Error('Input dispatch aborted')
      controller.abort(err)
      finish(() => reject(err))
    }

    const timer = setTimeout(() => {
      const err = new Error(`Input dispatch timed out after ${timeoutMs}ms`)
      controller.abort(err)
      finish(() => reject(err))
    }, timeoutMs)

    externalSignal?.addEventListener('abort', onExternalAbort, { once: true })

    run(controller.signal).then(
      (value) => finish(() => resolve(value)),
      (err) => finish(() => reject(err)),
    )
  })
}

/**
 * Dispatches human-like `/dev/uinput` hardware input to Linux nodes via `glass mcp`,
 * enforcing broadcast approval gating, abort-linked timeouts, and guaranteed `finally` modifier key release.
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
          await runWithTimeoutAndAbort(
            async (signal) => {
              const assertNotAborted = () => {
                if (signal.aborted) {
                  throw signal.reason instanceof Error
                    ? signal.reason
                    : new Error('Input dispatch aborted')
                }
              }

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
                  assertNotAborted()
                  await this.tools.invoke(MCP_TOOLS.GLASS_POINTER_MOVE, {
                    host: node.tailscaleHost,
                    x: pt.x,
                    y: pt.y,
                  })
                }
              }

              assertNotAborted()

              if (action.type === 'click' && pixelTarget) {
                await this.tools.invoke(MCP_TOOLS.GLASS_POINTER_CLICK, {
                  host: node.tailscaleHost,
                  x: pixelTarget.x,
                  y: pixelTarget.y,
                  button: action.button ?? 'left',
                  holdMs: randomKeyHoldMs(inputOpts),
                })
              } else if (action.type === 'type') {
                await this.tools.invoke(MCP_TOOLS.GLASS_KEYBOARD_TYPE, {
                  host: node.tailscaleHost,
                  text: action.text,
                  keyHoldMs: randomKeyHoldMs(inputOpts),
                })
              } else if (action.type === 'key' || action.type === 'hotkey') {
                if (activeModifiers.length > 0) modifiersEngaged = true
                await this.tools.invoke(MCP_TOOLS.GLASS_KEYBOARD_KEY, {
                  host: node.tailscaleHost,
                  key: action.key,
                  modifiers: activeModifiers,
                  holdMs: randomKeyHoldMs(inputOpts),
                })
              } else if (action.type === 'scroll') {
                await this.tools.invoke(MCP_TOOLS.GLASS_POINTER_SCROLL, {
                  host: node.tailscaleHost,
                  deltaY: action.deltaY ?? 120,
                })
              }
            },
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
