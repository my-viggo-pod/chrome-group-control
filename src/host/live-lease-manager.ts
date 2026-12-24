export const MAX_DECODERS_LIMIT = 16
export const MIN_IDLE_TIMEOUT_SEC = 15

interface ActiveLease {
  nodeId: string
  wokenAtMs: number
  timer: ReturnType<typeof setTimeout>
}

/**
 * Manages on-demand Glass live stream leases, enforcing the [1, 16] decoder
 * budget with FIFO/oldest-first eviction and per-node idle timeout cleanup.
 */
export class LiveStreamLeaseManager {
  private readonly leases = new Map<string, ActiveLease>()

  constructor(
    private readonly maxActiveDecoders: number,
    private readonly liveIdleTimeoutSec: number,
    private readonly onExpire: (nodeId: string) => void,
  ) {}

  getEffectiveCap(): number {
    return Math.min(MAX_DECODERS_LIMIT, Math.max(1, this.maxActiveDecoders))
  }

  /**
   * Returns nodeIds that must be evicted before waking `nodeId` so that
   * at most `getEffectiveCap()` streams remain active concurrently.
   */
  getNodesToEvictFor(nodeId: string): string[] {
    const cap = this.getEffectiveCap()
    const otherActiveLeases = [...this.leases.values()]
      .filter((lease) => lease.nodeId !== nodeId)
      .sort((a, b) => a.wokenAtMs - b.wokenAtMs)

    const overflowCount = otherActiveLeases.length - (cap - 1)
    if (overflowCount <= 0) return []
    return otherActiveLeases.slice(0, overflowCount).map((lease) => lease.nodeId)
  }

  activate(nodeId: string): string {
    this.release(nodeId)
    const wokenAtMs = Date.now()
    const timeoutMs = Math.max(MIN_IDLE_TIMEOUT_SEC, this.liveIdleTimeoutSec) * 1000
    const timer = setTimeout(() => {
      this.leases.delete(nodeId)
      this.onExpire(nodeId)
    }, timeoutMs)

    this.leases.set(nodeId, { nodeId, wokenAtMs, timer })
    return new Date(wokenAtMs).toISOString()
  }

  release(nodeId: string): void {
    const existing = this.leases.get(nodeId)
    if (existing) {
      clearTimeout(existing.timer)
      this.leases.delete(nodeId)
    }
  }

  dispose(): void {
    for (const lease of this.leases.values()) {
      clearTimeout(lease.timer)
    }
    this.leases.clear()
  }
}
