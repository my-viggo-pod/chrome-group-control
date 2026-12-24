import { afterEach, describe, expect, it, vi } from 'vitest'
import { LiveStreamLeaseManager } from '../src/host/live-lease-manager.js'

describe('LiveStreamLeaseManager', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('clamps maxActiveDecoders to [1, 16]', () => {
    const low = new LiveStreamLeaseManager(0, 60, () => {})
    const high = new LiveStreamLeaseManager(99, 60, () => {})
    const mid = new LiveStreamLeaseManager(4, 60, () => {})

    expect(low.getEffectiveCap()).toBe(1)
    expect(high.getEffectiveCap()).toBe(16)
    expect(mid.getEffectiveCap()).toBe(4)
  })

  it('evicts only the oldest overflowing streams when cap > 1', () => {
    vi.useFakeTimers()
    const mgr = new LiveStreamLeaseManager(2, 300, () => {})

    vi.setSystemTime(new Date('2026-12-24T10:00:00Z'))
    mgr.activate('linux-01')
    vi.setSystemTime(new Date('2026-12-24T10:00:05Z'))
    mgr.activate('linux-02')

    // Waking linux-03 with cap=2 should evict ONLY linux-01, keeping linux-02
    expect(mgr.getNodesToEvictFor('linux-03')).toEqual(['linux-01'])

    mgr.dispose()
  })

  it('fires onExpire after liveIdleTimeoutSec and clears timer on release/dispose', () => {
    vi.useFakeTimers()
    const expired: string[] = []
    const mgr = new LiveStreamLeaseManager(1, 20, (nodeId) => expired.push(nodeId))

    mgr.activate('linux-01')
    vi.advanceTimersByTime(19_999)
    expect(expired).toEqual([])

    vi.advanceTimersByTime(1)
    expect(expired).toEqual(['linux-01'])

    mgr.activate('linux-02')
    mgr.release('linux-02')
    vi.advanceTimersByTime(30_000)
    expect(expired).toEqual(['linux-01'])

    mgr.activate('linux-03')
    mgr.dispose()
    vi.advanceTimersByTime(30_000)
    expect(expired).toEqual(['linux-01'])
  })
})
