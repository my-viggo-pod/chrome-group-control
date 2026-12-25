import type { CordisClientContext } from '../shared/types.js'
import { GroupControlIcon } from './GroupControlIcon.js'
import { GroupControlWall } from './GroupControlWall.js'

export const name = 'chrome-group-control-client'
// Must remain a plain string array for DSH 0.3.x Cordis boot validation
export const inject = ['slots']

export const PANEL_ID = 'chrome-group-control'

/**
 * Mounts a single global entry in DSH `sidebar.panellist` (16px icon + label)
 * paired with a matching keyed `main` canvas slot for full-screen GroupControlWall.
 * Uses declaration-aware `ctx.slots.inject` so plugin activation order cannot race.
 */
export function apply(ctx: CordisClientContext) {
  const registerSidebar = () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: PANEL_ID,
        label: 'Chrome Group Control',
        order: 30,
      },
      GroupControlIcon,
    )

  const registerMain = () =>
    ctx.slots.register(
      {
        name: 'main',
        key: PANEL_ID,
      },
      GroupControlWall,
    )

  if (typeof ctx.slots.inject === 'function') {
    ctx.slots.inject('sidebar.panellist', registerSidebar)
    ctx.slots.inject('main', registerMain)
  } else {
    registerSidebar()
    registerMain()
  }
}
