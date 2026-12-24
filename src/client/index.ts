import type { CordisClientContext } from '../shared/types.js'
import { GroupControlWall } from './GroupControlWall.js'

export const name = 'chrome-group-control-client'
export const inject = ['slots']

/**
 * Mounts a single global entry button in DSH `sidebar.panellist` so the user
 * keeps native `dsh web` chat while switching the main canvas full-screen to GroupControlWall.
 */
export function apply(ctx: CordisClientContext) {
  ctx.slots.register('sidebar.panellist', {
    id: 'chrome-group-control',
    label: 'Chrome Group Control',
    order: 30,
    component: GroupControlWall,
  })
}
