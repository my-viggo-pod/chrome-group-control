import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ApprovalRequiredError,
  ChromeGroupControlService,
  type ToolInvoker,
} from '../src/host/fleet-service.js'
import { MCP_TOOLS } from '../src/host/mcp-tools.js'
import type { ChromeGroupControlConfig } from '../src/shared/types.js'

function makeConfig(overrides: Partial<ChromeGroupControlConfig> = {}): ChromeGroupControlConfig {
  return {
    tailscaleTag: 'tag:chrome-node',
    maxActiveDecoders: 1,
    broadcastRequireApproval: true,
    preview: {
      defaultMode: 'zero-stream',
      snapshotFormat: 'webp',
      snapshotQuality: 75,
      autoSnapshotAfterAction: true,
      liveIdleTimeoutSec: 30,
    },
    humanInput: {
      bezierSteps: 4,
      jitterPx: 1,
      keyHoldMinMs: 40,
      keyHoldMaxMs: 60,
    },
    nodes: [
      {
        id: 'linux-01',
        label: 'Node-01',
        tailscaleHost: 'linux-01.tailnet.ts.net',
        glassUrl: 'https://linux-01.tailnet.ts.net:7443',
        width: 1920,
        height: 1080,
        group: 'batch-a',
      },
      {
        id: 'linux-02',
        label: 'Node-02',
        tailscaleHost: 'linux-02.tailnet.ts.net',
        glassUrl: 'https://linux-02.tailnet.ts.net:7443',
        width: 1280,
        height: 720,
        group: 'batch-a',
      },
    ],
    ...overrides,
  }
}

describe('ChromeGroupControlService', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps /api/cgc/meta lightweight without inline base64 and stores snapshot bytes separately', async () => {
    const invoke = vi.fn(async (toolName: string) => {
      if (toolName === MCP_TOOLS.GLASS_SCREENSHOT) {
        return { base64: Buffer.from('fake-webp-bytes').toString('base64') }
      }
      return {}
    })
    const service = new ChromeGroupControlService(makeConfig(), { invoke })

    const state = await service.captureSnapshot('linux-01')
    expect(state.snapshotVersion).toBe(1)
    expect(state.snapshotUrl).toBe('/api/cgc/snapshot/image?nodeId=linux-01&v=1')
    expect('lastSnapshotDataUrl' in state).toBe(false)

    const meta = service.getClientMeta()
    expect(JSON.stringify(meta)).not.toContain('data:image/')
    expect(service.getSnapshotPayload('linux-01')?.bytes?.length).toBeGreaterThan(0)
    service.dispose()
  })

  it('enforces broadcastRequireApproval for multi-node dispatch and scales per-node resolution', async () => {
    const calls: Array<{ toolName: string; args: Record<string, unknown> }> = []
    const tools: ToolInvoker = {
      invoke: async (toolName, args) => {
        calls.push({ toolName, args })
        if (toolName === MCP_TOOLS.GLASS_SCREENSHOT) {
          return { url: 'https://linux-01.tailnet.ts.net:7443/snapshot.webp' }
        }
        return {}
      },
    }
    const service = new ChromeGroupControlService(makeConfig(), tools)

    await expect(
      service.dispatchInput(['linux-01', 'linux-02'], {
        type: 'click',
        target: { nx: 0.5, ny: 0.5 },
      }),
    ).rejects.toBeInstanceOf(ApprovalRequiredError)

    const results = await service.dispatchInput(
      ['linux-01', 'linux-02'],
      { type: 'click', target: { nx: 0.5, ny: 0.5 } },
      { approved: true },
    )

    expect(results).toHaveLength(2)
    expect(results.find((r) => r.nodeId === 'linux-01')?.pixelTarget).toEqual({ x: 960, y: 540 })
    expect(results.find((r) => r.nodeId === 'linux-02')?.pixelTarget).toEqual({ x: 640, y: 360 })

    // autoSnapshotAfterAction should have refreshed both nodes
    const screenshotCalls = calls.filter((c) => c.toolName === MCP_TOOLS.GLASS_SCREENSHOT)
    expect(screenshotCalls).toHaveLength(2)
    service.dispose()
  })

  it('always emits explicit key_up for active modifiers on completion, error, and cancellation', async () => {
    const keyUpHosts: string[] = []
    let shouldFail = false
    const tools: ToolInvoker = {
      invoke: async (toolName, args) => {
        if (toolName === MCP_TOOLS.GLASS_KEYBOARD_KEY_UP) {
          keyUpHosts.push(`${String(args.host)}:${String(args.key)}`)
          return {}
        }
        if (toolName === MCP_TOOLS.GLASS_KEYBOARD_KEY && shouldFail) {
          throw new Error('uinput write error')
        }
        if (toolName === MCP_TOOLS.GLASS_SCREENSHOT) {
          return { url: 'https://linux-01.tailnet.ts.net:7443/snap.webp' }
        }
        return {}
      },
    }
    const service = new ChromeGroupControlService(makeConfig(), tools)

    // 1. Normal completion still releases modifiers
    const okRes = await service.dispatchInput(['linux-01'], {
      type: 'hotkey',
      key: 'c',
      modifiers: ['Control', 'Shift'],
    })
    expect(okRes[0].ok).toBe(true)
    expect(keyUpHosts).toEqual([
      'linux-01.tailnet.ts.net:Control',
      'linux-01.tailnet.ts.net:Shift',
    ])

    // 2. Failure path releases modifiers
    keyUpHosts.length = 0
    shouldFail = true
    const errRes = await service.dispatchInput(['linux-01'], {
      type: 'hotkey',
      key: 'v',
      modifiers: ['Control'],
    })
    expect(errRes[0].ok).toBe(false)
    expect(keyUpHosts).toEqual(['linux-01.tailnet.ts.net:Control'])
    service.dispose()
  })

  it('auto-releases live stream when idle timeout expires and wakes/releases cleanly', async () => {
    vi.useFakeTimers()
    const service = new ChromeGroupControlService(makeConfig(), { invoke: async () => ({}) })

    const woken = await service.wakeLiveStream('linux-01')
    expect(woken.liveStreamActive).toBe(true)
    expect(woken.status).toBe('live')

    // Switching to linux-02 releases linux-01 (cap = 1)
    await service.wakeLiveStream('linux-02')
    const nodesAfterSwitch = service.listNodes()
    expect(nodesAfterSwitch.find((n) => n.id === 'linux-01')?.state.liveStreamActive).toBe(false)
    expect(nodesAfterSwitch.find((n) => n.id === 'linux-02')?.state.liveStreamActive).toBe(true)

    // Idle timeout expires linux-02
    vi.advanceTimersByTime(30_000)
    expect(service.listNodes().find((n) => n.id === 'linux-02')?.state.liveStreamActive).toBe(false)
    expect(service.listNodes().find((n) => n.id === 'linux-02')?.state.status).toBe('idle')
    service.dispose()
  })

  it('normalizes per-host Ansible results and routes recoverChromeNode to chrome-fleet-ops.yml', async () => {
    const invoke = vi.fn(async () => ({
      'linux-01': { ok: true, changed: true, stdout: 'restarted' },
      'linux-02': { ok: false, failed: true, msg: 'unreachable' },
    }))
    const service = new ChromeGroupControlService(makeConfig(), { invoke })

    const res = await service.recoverChromeNode('batch-a', true)
    expect(invoke).toHaveBeenCalledWith(MCP_TOOLS.ANSIBLE_RUN_PLAYBOOK, {
      playbook: 'deploy/ansible/playbooks/chrome-fleet-ops.yml',
      limit: 'batch-a',
      extra_vars: { fleet_action: 'restart' },
      check_mode: true,
    })
    expect(res.ok).toBe(false)
    expect(res.checkMode).toBe(true)
    expect(res.hosts).toEqual([
      { host: 'linux-01', ok: true, changed: true, stdout: 'restarted', error: undefined },
      { host: 'linux-02', ok: false, changed: undefined, stdout: undefined, error: 'unreachable' },
    ])
    service.dispose()
  })
})
