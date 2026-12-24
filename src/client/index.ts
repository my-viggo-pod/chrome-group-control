import { GroupControlWall } from './GroupControlWall.js'

export const name = 'chrome-group-control-client'
export const inject = ['slots']

/**
 * Mounts a single global entry button in DSH `sidebar.panellist` so the user
 * keeps native `dsh web` chat while switching the main canvas full-screen to GroupControlWall.
 */
export function apply(ctx: any) {
  ctx.slots.register('sidebar.panellist', {
    id: 'chrome-group-control',
    label: 'Chrome 群控墙',
    order: 30,
    component: GroupControlWall,
  })
}
