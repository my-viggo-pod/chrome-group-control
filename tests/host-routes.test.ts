import { describe, expect, it, vi } from 'vitest'
import { apply } from '../src/host/index.js'
import { MCP_TOOLS } from '../src/host/mcp-tools.js'
import type {
  ChromeGroupControlConfig,
  CordisHostContext,
  RouteHandler,
} from '../src/shared/types.js'

function createMockHost() {
  const routes = new Map<string, RouteHandler>()
  const registeredTools: string[] = []
  let onDispose: (() => void) | undefined

  const ctx: CordisHostContext = {
    tools: {
      invoke: vi.fn(async (toolName: string) => {
        if (toolName === MCP_TOOLS.GLASS_SCREENSHOT) {
          return { base64: Buffer.from('webp-image-data').toString('base64') }
        }
        return {}
      }),
      register: (def) => {
        registeredTools.push(def.name)
      },
    },
    webServer: {
      route: (path, handler) => {
        routes.set(path, handler)
      },
    },
    on: (_event, listener) => {
      onDispose = listener
    },
  }

  const config: ChromeGroupControlConfig = {
    tailscaleTag: 'tag:chrome-node',
    maxActiveDecoders: 1,
    broadcastRequireApproval: true,
    humanInput: { bezierSteps: 4, jitterPx: 1, keyHoldMinMs: 40, keyHoldMaxMs: 60 },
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
  }

  apply(ctx, config)
  return { ctx, routes, registeredTools, dispose: () => onDispose?.() }
}

describe('host routes & plugin registration', () => {
  it('registers expected tools and omits unrequested /api/cgc/ansible route', () => {
    const { ctx, routes, registeredTools, dispose } = createMockHost()
    expect(ctx.chromeGroupControl).toBeDefined()
    expect(registeredTools).toEqual([
      'cgc_list_nodes',
      'cgc_snapshot',
      'cgc_uinput_act',
      'cgc_broadcast_act',
      'cgc_ansible_exec',
      'cgc_recover_chrome',
    ])
    expect(routes.has('/api/cgc/ansible')).toBe(false)
    expect(routes.has('/api/cgc/meta')).toBe(true)
    expect(routes.has('/api/cgc/snapshot/image')).toBe(true)
    dispose()
  })

  it('validates POST payloads with Zod (400) and enforces broadcastRequireApproval (403 -> 200)', async () => {
    const { routes, dispose } = createMockHost()
    const broadcast = routes.get('/api/cgc/broadcast')!

    const badRes = (await broadcast(
      new Request('http://localhost/api/cgc/broadcast', {
        method: 'POST',
        body: JSON.stringify({ nodeIds: [], action: { type: 'click' } }),
      }),
    )) as Response
    expect(badRes.status).toBe(400)

    const unapprovedRes = (await broadcast(
      new Request('http://localhost/api/cgc/broadcast', {
        method: 'POST',
        body: JSON.stringify({
          nodeIds: ['linux-01', 'linux-02'],
          action: { type: 'click', target: { nx: 0.5, ny: 0.5 } },
        }),
      }),
    )) as Response
    expect(unapprovedRes.status).toBe(403)
    const unapprovedJson = (await unapprovedRes.json()) as { requiresApproval?: boolean }
    expect(unapprovedJson.requiresApproval).toBe(true)

    const okRes = (await broadcast(
      new Request('http://localhost/api/cgc/broadcast', {
        method: 'POST',
        body: JSON.stringify({
          nodeIds: ['linux-01', 'linux-02'],
          approved: true,
          action: { type: 'click', target: { nx: 0.5, ny: 0.5 } },
        }),
      }),
    )) as Response
    expect(okRes.status).toBe(200)
    dispose()
  })

  it('serves static snapshot bytes via /api/cgc/snapshot/image after capture', async () => {
    const { routes, dispose } = createMockHost()
    const snapHandler = routes.get('/api/cgc/snapshot')!
    const imageHandler = routes.get('/api/cgc/snapshot/image')!

    const snapRes = (await snapHandler(
      new Request('http://localhost/api/cgc/snapshot', {
        method: 'POST',
        body: JSON.stringify({ nodeId: 'linux-01' }),
      }),
    )) as Response
    expect(snapRes.status).toBe(200)

    const imgRes = (await imageHandler(
      new Request('http://localhost/api/cgc/snapshot/image?nodeId=linux-01&v=1'),
    )) as Response
    expect(imgRes.status).toBe(200)
    expect(imgRes.headers.get('Content-Type')).toBe('image/webp')
    dispose()
  })

  it('maps NodeNotFoundError to 404 on single-node routes', async () => {
    const { routes, dispose } = createMockHost()
    const wake = routes.get('/api/cgc/live/wake')!

    const notFoundRes = (await wake(
      new Request('http://localhost/api/cgc/live/wake', {
        method: 'POST',
        body: JSON.stringify({ nodeId: 'non-existent-node' }),
      }),
    )) as Response
    expect(notFoundRes.status).toBe(404)
    dispose()
  })
})
