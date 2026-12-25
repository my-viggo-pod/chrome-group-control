import type { HumanInputOptions } from '../shared/types.js'

export interface Point2D {
  x: number
  y: number
}

export const DEFAULT_HUMAN_INPUT: HumanInputOptions = {
  bezierSteps: 18,
  jitterPx: 2.5,
  keyHoldMinMs: 42,
  keyHoldMaxMs: 118,
}

/**
 * Generate a cubic Bezier pointer trajectory with subtle human micro-jitter
 * so kernel `/dev/uinput` mouse motion does not teleport linearly.
 */
export function generateBezierPath(
  start: Point2D,
  end: Point2D,
  opts: Partial<HumanInputOptions> = {},
): Point2D[] {
  const { bezierSteps, jitterPx } = { ...DEFAULT_HUMAN_INPUT, ...opts }
  const steps = Math.max(4, bezierSteps)
  const dx = end.x - start.x
  const dy = end.y - start.y
  const spread = Math.min(120, Math.hypot(dx, dy) * 0.25)

  const cp1: Point2D = {
    x: start.x + dx * 0.3 + (Math.random() - 0.5) * spread,
    y: start.y + dy * 0.3 + (Math.random() - 0.5) * spread,
  }
  const cp2: Point2D = {
    x: start.x + dx * 0.7 + (Math.random() - 0.5) * spread,
    y: start.y + dy * 0.7 + (Math.random() - 0.5) * spread,
  }

  const points: Point2D[] = []
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    // Ease-in-out timing curve
    const u = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
    const inv = 1 - u

    const bx =
      inv * inv * inv * start.x +
      3 * inv * inv * u * cp1.x +
      3 * inv * u * u * cp2.x +
      u * u * u * end.x
    const by =
      inv * inv * inv * start.y +
      3 * inv * inv * u * cp1.y +
      3 * inv * u * u * cp2.y +
      u * u * u * end.y

    const isLast = i === steps
    const jx = isLast ? 0 : (Math.random() - 0.5) * 2 * jitterPx
    const jy = isLast ? 0 : (Math.random() - 0.5) * 2 * jitterPx
    points.push({ x: Math.round(bx + jx), y: Math.round(by + jy) })
  }
  return points
}

export function randomKeyHoldMs(opts: Partial<HumanInputOptions> = {}): number {
  const { keyHoldMinMs, keyHoldMaxMs } = { ...DEFAULT_HUMAN_INPUT, ...opts }
  const low = Math.min(keyHoldMinMs, keyHoldMaxMs)
  const high = Math.max(keyHoldMinMs, keyHoldMaxMs)
  return Math.round(low + Math.random() * (high - low))
}

/**
 * Scale normalized coordinates in [0, 1] to 0-indexed pixel coordinates [0, width - 1] x [0, height - 1].
 */
export function scaleNormalizedPoint(
  nx: number,
  ny: number,
  width: number,
  height: number,
): Point2D {
  const clampedX = Math.max(0, Math.min(1, nx))
  const clampedY = Math.max(0, Math.min(1, ny))
  const maxX = Math.max(0, width - 1)
  const maxY = Math.max(0, height - 1)
  return {
    x: Math.min(maxX, Math.round(clampedX * width)),
    y: Math.min(maxY, Math.round(clampedY * height)),
  }
}
