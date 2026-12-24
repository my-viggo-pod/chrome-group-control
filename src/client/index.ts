import type { CordisClientContext } from '../shared/types.js'
import { GroupControlWall } from './GroupControlWall.js'

export const name = 'chrome-group-control-client'
export const inject = ['slots']

/**
 * Mounts a single global entry button in DSH `sidebar.panellist` so the user
 * keeps native `dsh web` chat while switching the main canvas full-screen to GroupControlWall,
 * plus an optional `shell.overlay` full-viewport takeover hook.
 */
export function apply(ctx: CordisClientContext) {
  ctx.slots.register('sidebar.panellist', {
    id: 'chrome-group-control',
    label: 'Chrome Group Control',
    order: 30,
    component: GroupControlWall,
  })

  ctx.slots.register('shell.overlay', {
    id: 'chrome-group-control-overlay',
    label: 'Chrome Group Control Overlay',
    order: 30,
    component: GroupControlWall,
  })
}
