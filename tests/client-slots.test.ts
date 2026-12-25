import { describe, expect, it, vi } from 'vitest'
import { apply, inject, name, PANEL_ID } from '../src/client/index.js'
import { GroupControlIcon } from '../src/client/GroupControlIcon.js'
import { GroupControlWall } from '../src/client/GroupControlWall.js'
import type { CordisClientContext, DshSlotOptions } from '../src/shared/types.js'

describe('DSH 0.3.x client slot registration', () => {
  it('exports plain string-array inject and registers sidebar.panellist + main keyed slot via ctx.slots.inject', () => {
    expect(name).toBe('chrome-group-control-client')
    expect(Array.isArray(inject)).toBe(true)
    expect(inject).toEqual(['slots'])

    const injectedSlots: string[] = []
    const registered: Array<{ options: DshSlotOptions; component: unknown }> = []

    const ctx: CordisClientContext = {
      slots: {
        inject: vi.fn((slotName: string, cb: () => void) => {
          injectedSlots.push(slotName)
          cb()
        }),
        register: vi.fn((options: DshSlotOptions, component: unknown) => {
          registered.push({ options, component })
        }),
      },
    }

    apply(ctx)

    expect(injectedSlots).toEqual(['sidebar.panellist', 'main'])
    expect(registered).toHaveLength(2)

    expect(registered[0]).toEqual({
      options: {
        name: 'sidebar.panellist',
        id: PANEL_ID,
        label: 'Chrome Group Control',
        order: 30,
      },
      component: GroupControlIcon,
    })

    expect(registered[1]).toEqual({
      options: {
        name: 'main',
        key: PANEL_ID,
      },
      component: GroupControlWall,
    })
  })

  it('falls back to direct ctx.slots.register when ctx.slots.inject is absent', () => {
    const registered: Array<{ options: DshSlotOptions; component: unknown }> = []

    const ctx: CordisClientContext = {
      slots: {
        register: vi.fn((options: DshSlotOptions, component: unknown) => {
          registered.push({ options, component })
        }),
      },
    }

    apply(ctx)

    expect(registered).toHaveLength(2)
    expect(registered[0]?.options).toEqual({
      name: 'sidebar.panellist',
      id: PANEL_ID,
      label: 'Chrome Group Control',
      order: 30,
    })
    expect(registered[1]?.options).toEqual({
      name: 'main',
      key: PANEL_ID,
    })
  })
})
