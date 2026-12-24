import { describe, expect, it } from 'vitest'
import {
  DEFAULT_HUMAN_INPUT,
  generateBezierPath,
  randomKeyHoldMs,
  scaleNormalizedPoint,
} from '../src/host/human-input.js'

describe('human-input', () => {
  it('generates a curved Bezier path with minimum 4 steps and exact final endpoint', () => {
    const start = { x: 100, y: 120 }
    const end = { x: 960, y: 540 }
    const path = generateBezierPath(start, end, { bezierSteps: 12, jitterPx: 2 })

    expect(path).toHaveLength(12)
    expect(path[path.length - 1]).toEqual(end)

    const shortPath = generateBezierPath(start, end, { bezierSteps: 1 })
    expect(shortPath).toHaveLength(4)
    expect(shortPath[shortPath.length - 1]).toEqual(end)
  })

  it('produces randomized key hold durations strictly within [min, max]', () => {
    for (let i = 0; i < 50; i++) {
      const ms = randomKeyHoldMs(DEFAULT_HUMAN_INPUT)
      expect(ms).toBeGreaterThanOrEqual(DEFAULT_HUMAN_INPUT.keyHoldMinMs)
      expect(ms).toBeLessThanOrEqual(DEFAULT_HUMAN_INPUT.keyHoldMaxMs)
    }

    // Swapped min/max should still stay bounded
    for (let i = 0; i < 20; i++) {
      const ms = randomKeyHoldMs({ keyHoldMinMs: 100, keyHoldMaxMs: 50 })
      expect(ms).toBeGreaterThanOrEqual(50)
      expect(ms).toBeLessThanOrEqual(100)
    }
  })

  it('scales normalized coordinates across heterogeneous resolutions and clamps [0, dim-1]', () => {
    expect(scaleNormalizedPoint(0.5, 0.5, 1920, 1080)).toEqual({ x: 960, y: 540 })
    expect(scaleNormalizedPoint(0.5, 0.5, 1280, 720)).toEqual({ x: 640, y: 360 })
    expect(scaleNormalizedPoint(0, 0, 1920, 1080)).toEqual({ x: 0, y: 0 })
    expect(scaleNormalizedPoint(1, 1, 1920, 1080)).toEqual({ x: 1919, y: 1079 })
    expect(scaleNormalizedPoint(-0.4, 1.8, 1280, 720)).toEqual({ x: 0, y: 719 })
  })
})
