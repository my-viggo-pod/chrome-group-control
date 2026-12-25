import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  ApprovalRequiredError,
  InputDispatcher,
  type DispatchInputOptions,
} from './input-dispatcher.js'
import { LiveStreamLeaseManager } from './live-lease-manager.js'
import { MCP_TOOLS, type ToolInvoker } from './mcp-tools.js'
import { SnapshotStore } from './snapshot-store.js'
import type {
  AnsibleBatchRequest,
  AnsibleBatchResult,
  AnsibleHostResult,
  ChromeGroupControlConfig,
  ClientMetaResponse,
  LinuxNode,
  NodeDispatchResult,
  NodeRuntimeMeta,
  NodeSnapshotPayload,
  NodeWithMeta,
  NormalizedInputAction,
  PreviewConfig,
} from '../shared/types.js'

const execFileAsync = promisify(execFile)

export const TAILSCALE_STATUS_TIMEOUT_MS = 5_000

export class NodeNotFoundError extends Error {
  readonly code = 'NODE_NOT_FOUND'

  constructor(nodeId: string) {
    super(`Unknown Linux node: ${nodeId}`)
    this.name = 'NodeNotFoundError'
  }
}

export { ApprovalRequiredError, type DispatchInputOptions, type ToolInvoker }

export const DEFAULT_PREVIEW_CONFIG: PreviewConfig = {
  defaultMode: 'zero-stream',
  snapshotFormat: 'webp',
  snapshotQuality: 75,
  autoSnapshotAfterAction: true,
  liveIdleTimeoutSec: 300,
}

interface TailscalePeer {
  HostName?: string
  DNSName?: string
  TailscaleIPs?: string[]
  Tags?: string[]
}

function normalizeAnsibleHostResults(raw: unknown): AnsibleHostResult[] {
  if (!raw || typeof raw !== 'object') return []
  const record = raw as Record<string, unknown>

  if (Array.isArray(record.hosts)) {
    return record.hosts
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => ({
        host: String(item.host ?? item.name ?? 'unknown'),
        ok: Boolean(item.ok ?? !item.failed),
        changed: typeof item.changed === 'boolean' ? item.changed : undefined,
        stdout: typeof item.stdout === 'string' ? item.stdout : undefined,
        error:
          typeof item.error === 'string'
            ? item.error
            : typeof item.msg === 'string'
              ? item.msg
              : undefined,
      }))
  }

  const perHostMap = (record.plays ?? record.results ?? record.stats ?? record) as Record<
    string,
    unknown
  >
  if (perHostMap && typeof perHostMap === 'object' && !Array.isArray(perHostMap)) {
    const entries: AnsibleHostResult[] = []
    for (const [host, value] of Object.entries(perHostMap)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      const v = value as Record<string, unknown>
      const failed =
        Boolean(v.failed) || Number(v.failures ?? 0) > 0 || Number(v.unreachable ?? 0) > 0
      entries.push({
        host,
        ok: typeof v.ok === 'boolean' ? v.ok && !failed : !failed,
        changed:
          typeof v.changed === 'boolean' ? v.changed : Number(v.changed ?? 0) > 0 || undefined,
        stdout: typeof v.stdout === 'string' ? v.stdout : undefined,
        error:
          typeof v.msg === 'string'
            ? v.msg
            : typeof v.stderr === 'string'
              ? v.stderr
              : undefined,
      })
    }
    return entries
  }

  return []
}

/**
 * Core orchestration facade mounted as `ctx.chromeGroupControl`.
 * Delegates snapshot storage, live-stream lease eviction, and uinput dispatch
 * to focused collaborators while keeping `/api/cgc/meta` strictly lightweight JSON.
 */
export class ChromeGroupControlService {
  private readonly previewCfg: PreviewConfig
  private readonly nodes: LinuxNode[]
  private readonly states = new Map<string, NodeRuntimeMeta>()
  private readonly snapshots = new SnapshotStore()
  private readonly leases: LiveStreamLeaseManager
  private readonly dispatcher: InputDispatcher
  private lastInventorySyncAt?: string
  private lastInventorySyncError?: string

  constructor(
    private readonly config: ChromeGroupControlConfig,
    private readonly tools: ToolInvoker,
  ) {
    this.previewCfg = { ...DEFAULT_PREVIEW_CONFIG, ...config.preview }
    this.nodes = config.nodes.map((n) => ({ ...n }))
    for (const node of this.nodes) {
      this.states.set(node.id, this.createInitialState(node.id))
    }

    this.leases = new LiveStreamLeaseManager(
      config.maxActiveDecoders,
      this.previewCfg.liveIdleTimeoutSec,
      (expiredNodeId) => {
        const state = this.getOrInitState(expiredNodeId)
        state.liveStreamActive = false
        state.liveWokenAt = undefined
        if (state.status === 'live') state.status = 'idle'
      },
    )

    this.dispatcher = new InputDispatcher(
      tools,
      config.humanInput,
      config.broadcastRequireApproval,
    )
  }

  listNodes(group?: string): NodeWithMeta[] {
    const filtered = group ? this.nodes.filter((n) => n.group === group) : this.nodes
    return filtered.map((node) => ({
      ...node,
      state: { ...this.getOrInitState(node.id) },
    }))
  }

  getClientMeta(): ClientMetaResponse {
    return {
      nodes: this.listNodes(),
      maxActiveDecoders: this.leases.getEffectiveCap(),
      broadcastRequireApproval: this.config.broadcastRequireApproval,
      preview: this.previewCfg,
      lastInventorySyncAt: this.lastInventorySyncAt,
      lastInventorySyncError: this.lastInventorySyncError,
    }
  }

  getSnapshotPayload(nodeId: string): NodeSnapshotPayload | undefined {
    return this.snapshots.get(nodeId)
  }

  /**
   * Refresh fleet inventory from local Tailscale status filtered by `config.tailscaleTag`,
   * resolving MagicDNS hostnames for SSH and Glass preview endpoints.
   * Records sync timestamp/error for observability and preserves static configured nodes on failure.
   */
  async refreshFleetInventory(): Promise<NodeWithMeta[]> {
    try {
      const { stdout } = await execFileAsync('tailscale', ['status', '--json'], {
        timeout: TAILSCALE_STATUS_TIMEOUT_MS,
      })
      const parsed = JSON.parse(stdout) as { Peer?: Record<string, TailscalePeer> }
      const peers = Object.values(parsed.Peer ?? {})
      const requiredTag = this.config.tailscaleTag
      const discoveredIds = new Set<string>()

      for (const peer of peers) {
        if (requiredTag && !peer.Tags?.includes(requiredTag)) continue
        const magicDns = peer.DNSName?.replace(/\.$/, '')
        const fallbackIp = peer.TailscaleIPs?.[0]
        const host = magicDns || fallbackIp
        if (!host) continue

        const id = peer.HostName || host.split('.')[0]
        discoveredIds.add(id)
        const existing = this.nodes.find((n) => n.id === id || n.tailscaleHost === host)
        if (existing) {
          existing.tailscaleHost = host
          if (!existing.glassUrl) existing.glassUrl = `https://${host}:7443`
        } else {
          const discovered: LinuxNode = {
            id,
            label: id,
            tailscaleHost: host,
            glassUrl: `https://${host}:7443`,
            width: 1920,
            height: 1080,
            group: 'discovered',
          }
          this.nodes.push(discovered)
          this.states.set(discovered.id, this.createInitialState(discovered.id))
        }
      }

      // Prune stale dynamically-discovered nodes and free their cached snapshots
      for (let i = this.nodes.length - 1; i >= 0; i--) {
        const node = this.nodes[i]
        if (node.group === 'discovered' && !discoveredIds.has(node.id)) {
          this.nodes.splice(i, 1)
          this.states.delete(node.id)
          this.snapshots.delete(node.id)
          this.leases.release(node.id)
        }
      }

      this.lastInventorySyncAt = new Date().toISOString()
      this.lastInventorySyncError = undefined
    } catch (err) {
      this.lastInventorySyncError = err instanceof Error ? err.message : String(err)
    }
    return this.listNodes()
  }

  /**
   * Capture a single static WebP/PNG snapshot without starting continuous video streaming.
   * Returns lightweight metadata (never inline base64).
   */
  async captureSnapshot(nodeId: string): Promise<NodeRuntimeMeta> {
    const node = this.findNodeOrThrow(nodeId)
    const state = this.getOrInitState(nodeId)
    try {
      const result = await this.snapshots.capture(node, this.previewCfg, this.tools)
      state.lastSnapshotAt = result.capturedAt
      state.snapshotVersion = result.version
      state.snapshotUrl = result.snapshotUrl
      state.lastError = undefined
      if (!state.liveStreamActive) state.status = 'idle'
    } catch (err) {
      state.status = 'error'
      state.lastError = err instanceof Error ? err.message : String(err)
    }
    return { ...state }
  }

  /**
   * Wake a single node's Glass live stream on demand, evicting only the oldest
   * streams exceeding the [1, 16] decoder budget.
   */
  async wakeLiveStream(nodeId: string): Promise<NodeRuntimeMeta> {
    const node = this.findNodeOrThrow(nodeId)
    const toEvict = this.leases.getNodesToEvictFor(node.id)
    if (toEvict.length > 0) {
      await Promise.allSettled(toEvict.map((id) => this.releaseLiveStream(id)))
    }

    const wokenAt = this.leases.activate(node.id)
    const state = this.getOrInitState(node.id)
    state.liveStreamActive = true
    state.status = 'live'
    state.liveWokenAt = wokenAt
    state.lastError = undefined
    return { ...state }
  }

  /**
   * Release an active live stream and transition the node back to zero-stream state.
   */
  async releaseLiveStream(nodeId: string): Promise<NodeRuntimeMeta> {
    this.leases.release(nodeId)
    const state = this.getOrInitState(nodeId)
    state.liveStreamActive = false
    state.liveWokenAt = undefined
    if (state.status === 'live') state.status = 'idle'
    return { ...state }
  }

  /**
   * Fan out a normalized hardware input action to one or N Linux nodes via `glass mcp`.
   */
  async dispatchInput(
    nodeIds: string[],
    action: NormalizedInputAction,
    options: DispatchInputOptions = {},
  ): Promise<NodeDispatchResult[]> {
    const targets = this.nodes.filter((n) => nodeIds.includes(n.id))
    return this.dispatcher.dispatch(targets, action, options, {
      onStart: (node) => {
        const state = this.getOrInitState(node.id)
        if (!state.liveStreamActive) state.status = 'acting'
      },
      onComplete: async (node) => {
        const state = this.getOrInitState(node.id)
        if (this.previewCfg.autoSnapshotAfterAction && !state.liveStreamActive) {
          const snap = await this.captureSnapshot(node.id)
          return snap.lastSnapshotAt
        }
        if (!state.liveStreamActive) state.status = 'idle'
        return undefined
      },
      onError: (node, message) => {
        const state = this.getOrInitState(node.id)
        state.status = 'error'
        state.lastError = message
      },
    })
  }

  /**
   * Dispatch batch Linux commands or playbooks over Tailscale SSH via `ansible-flow-mcp`
   * and return per-host structured success/failure results.
   */
  async execAnsibleBatch(request: AnsibleBatchRequest): Promise<AnsibleBatchResult> {
    const checkMode = request.checkMode ?? true
    try {
      const raw = request.playbook
        ? await this.tools.invoke(MCP_TOOLS.ANSIBLE_RUN_PLAYBOOK, {
            playbook: request.playbook,
            limit: request.groupOrHosts,
            extra_vars: request.args ?? {},
            check_mode: checkMode,
          })
        : await this.tools.invoke(MCP_TOOLS.ANSIBLE_RUN_MODULE, {
            hosts: request.groupOrHosts,
            module: request.module ?? 'ping',
            args: request.args ?? {},
            check_mode: checkMode,
          })

      const hosts = normalizeAnsibleHostResults(raw)
      if (hosts.length === 0) {
        const explicitOk =
          raw !== null &&
          typeof raw === 'object' &&
          !Array.isArray(raw) &&
          (raw as Record<string, unknown>).ok === true &&
          !(raw as Record<string, unknown>).failed
        if (!explicitOk) {
          return {
            ok: false,
            checkMode,
            hosts: [
              {
                host: request.groupOrHosts,
                ok: false,
                error:
                  typeof raw === 'string' && raw.trim().length > 0
                    ? raw
                    : 'Unrecognized or empty Ansible response',
              },
            ],
            raw,
          }
        }
        return { ok: true, checkMode, hosts: [], raw }
      }

      const ok = hosts.every((h) => h.ok)
      return { ok, checkMode, hosts, raw }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return {
        ok: false,
        checkMode,
        hosts: [{ host: request.groupOrHosts, ok: false, error: message }],
      }
    }
  }

  /**
   * Recover an unresponsive Chrome instance declaratively via the repository's
   * `chrome-fleet-ops.yml` playbook instead of blind GUI clicks.
   */
  async recoverChromeNode(target: string, checkMode = false): Promise<AnsibleBatchResult> {
    return this.execAnsibleBatch({
      groupOrHosts: target,
      playbook: 'deploy/ansible/playbooks/chrome-fleet-ops.yml',
      args: { fleet_action: 'restart' },
      checkMode,
    })
  }

  dispose(): void {
    this.leases.dispose()
    this.snapshots.clear()
  }

  private createInitialState(nodeId: string): NodeRuntimeMeta {
    return {
      nodeId,
      status: 'idle',
      liveStreamActive: false,
      snapshotVersion: 0,
    }
  }

  private findNodeOrThrow(nodeId: string): LinuxNode {
    const node = this.nodes.find((n) => n.id === nodeId)
    if (!node) throw new NodeNotFoundError(nodeId)
    return node
  }

  private getOrInitState(nodeId: string): NodeRuntimeMeta {
    let state = this.states.get(nodeId)
    if (!state) {
      state = this.createInitialState(nodeId)
      this.states.set(nodeId, state)
    }
    return state
  }
}
