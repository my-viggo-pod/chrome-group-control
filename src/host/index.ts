import type { z } from 'zod'
import { broadcastRequestSchema, nodeIdRequestSchema } from '../shared/schemas.js'
import type {
  ChromeGroupControlConfig,
  CordisHostContext,
  NodeRuntimeMeta,
} from '../shared/types.js'
import {
  ApprovalRequiredError,
  ChromeGroupControlService,
  NodeNotFoundError,
} from './fleet-service.js'
import { registerFleetTools } from './tools.js'

export const name = 'chrome-group-control'
export const inject = ['tools', 'webServer']

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function mapErrorToResponse(err: unknown): Response {
  if (err instanceof NodeNotFoundError) {
    return jsonResponse({ error: err.message }, 404)
  }
  if (err instanceof ApprovalRequiredError) {
    return jsonResponse({ error: err.message, requiresApproval: true }, 403)
  }
  const message = err instanceof Error ? err.message : String(err)
  return jsonResponse({ error: message }, 500)
}

async function parseJsonBody<T>(
  req: Request,
  schema: z.ZodType<T>,
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return { ok: false, response: jsonResponse({ error: 'Invalid JSON request body' }, 400) }
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    return {
      ok: false,
      response: jsonResponse(
        { error: 'Validation failed', details: parsed.error.flatten() },
        400,
      ),
    }
  }
  return { ok: true, data: parsed.data }
}

function handleNodeRoute(handler: (nodeId: string) => Promise<NodeRuntimeMeta>) {
  return async (req: Request): Promise<Response> => {
    const parsed = await parseJsonBody(req, nodeIdRequestSchema)
    if (!parsed.ok) return parsed.response
    try {
      const state = await handler(parsed.data.nodeId)
      return jsonResponse({ state })
    } catch (err) {
      return mapErrorToResponse(err)
    }
  }
}

/**
 * DSH 0.3.x Cordis plugin host entry.
 * Exposes lightweight JSON control/snapshot/wake/release routes; NEVER proxies video streams.
 */
export function apply(ctx: CordisHostContext, config: ChromeGroupControlConfig) {
  const service = new ChromeGroupControlService(config, ctx.tools)
  ctx.chromeGroupControl = service
  ctx.on?.('dispose', () => service.dispose())

  // Trigger non-blocking Tailscale MagicDNS inventory refresh on plugin startup
  void service.refreshFleetInventory()

  registerFleetTools(ctx.tools, service)

  ctx.webServer.route('/api/cgc/meta', () => jsonResponse(service.getClientMeta()))

  ctx.webServer.route(
    '/api/cgc/snapshot',
    handleNodeRoute((nodeId) => service.captureSnapshot(nodeId)),
  )

  ctx.webServer.route('/api/cgc/snapshot/image', (req: Request) => {
    const url = new URL(req.url, 'http://localhost')
    const nodeId = url.searchParams.get('nodeId')
    if (!nodeId) return jsonResponse({ error: 'Missing nodeId query parameter' }, 400)

    const payload = service.getSnapshotPayload(nodeId)
    if (!payload) return jsonResponse({ error: 'Snapshot not found' }, 404)

    if (payload.directUrl) {
      return Response.redirect(payload.directUrl, 302)
    }
    if (!payload.bytes) {
      return jsonResponse({ error: 'Snapshot image unavailable' }, 404)
    }

    return new Response(Buffer.from(payload.bytes), {
      status: 200,
      headers: {
        'Content-Type': `image/${payload.format}`,
        'Cache-Control': 'no-store',
      },
    })
  })

  ctx.webServer.route(
    '/api/cgc/live/wake',
    handleNodeRoute((nodeId) => service.wakeLiveStream(nodeId)),
  )

  ctx.webServer.route(
    '/api/cgc/live/release',
    handleNodeRoute((nodeId) => service.releaseLiveStream(nodeId)),
  )

  ctx.webServer.route('/api/cgc/broadcast', async (req: Request) => {
    const parsed = await parseJsonBody(req, broadcastRequestSchema)
    if (!parsed.ok) return parsed.response
    try {
      const results = await service.dispatchInput(parsed.data.nodeIds, parsed.data.action, {
        approved: parsed.data.approved,
        timeoutMs: parsed.data.timeoutMs,
      })
      return jsonResponse({ results })
    } catch (err) {
      return mapErrorToResponse(err)
    }
  })
}
