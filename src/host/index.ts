import { ChromeGroupControlService } from './fleet-service.js'
import { registerFleetTools } from './tools.js'
import type { ChromeGroupControlConfig } from '../shared/types.js'

export const name = 'chrome-group-control'
export const inject = ['tools', 'webServer']

/**
 * DSH 0.3.x Cordis plugin host entry.
 * Exposes lightweight JSON control/snapshot/wake/release routes; NEVER proxies video streams.
 */
export function apply(ctx: any, config: ChromeGroupControlConfig) {
  const service = new ChromeGroupControlService(config, ctx.tools)
  ctx.chromeGroupControl = service
  ctx.on?.('dispose', () => service.dispose())

  registerFleetTools(ctx.tools, service)

  ctx.webServer.route('/api/cgc/meta', () => service.getClientMeta())

  ctx.webServer.route('/api/cgc/snapshot', async (req: Request) => {
    const body = (await req.json()) as { nodeId: string }
    const state = await service.captureSnapshot(body.nodeId)
    return { state }
  })

  ctx.webServer.route('/api/cgc/live/wake', async (req: Request) => {
    const body = (await req.json()) as { nodeId: string }
    const state = await service.wakeLiveStream(body.nodeId)
    return { state }
  })

  ctx.webServer.route('/api/cgc/live/release', async (req: Request) => {
    const body = (await req.json()) as { nodeId: string }
    const state = await service.releaseLiveStream(body.nodeId)
    return { state }
  })

  ctx.webServer.route('/api/cgc/broadcast', async (req: Request) => {
    const body = (await req.json()) as { nodeIds: string[]; action: any }
    const results = await service.dispatchInput(body.nodeIds, body.action)
    return { results }
  })

  ctx.webServer.route('/api/cgc/ansible', async (req: Request) => {
    const body = (await req.json()) as any
    const result = await service.execAnsibleBatch(body)
    return { result }
  })
}
