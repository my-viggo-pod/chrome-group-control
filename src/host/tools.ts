import { z } from 'zod'
import type { ChromeGroupControlService } from './fleet-service.js'

export interface DshToolRegistry {
  register(def: {
    name: string
    description: string
    inputSchema: z.ZodTypeAny
    execute: (input: any) => Promise<unknown>
  }): void
}

const normalizedActionSchema = z.object({
  type: z.enum(['click', 'move', 'type', 'key', 'hotkey', 'scroll']),
  nx: z.number().min(0).max(1).optional(),
  ny: z.number().min(0).max(1).optional(),
  fromNx: z.number().min(0).max(1).optional(),
  fromNy: z.number().min(0).max(1).optional(),
  button: z.enum(['left', 'right', 'middle']).optional(),
  text: z.string().optional(),
  key: z.string().optional(),
  modifiers: z.array(z.enum(['Control', 'Alt', 'Shift', 'Meta'])).optional(),
  deltaY: z.number().optional(),
})

export function registerFleetTools(
  registry: DshToolRegistry,
  service: ChromeGroupControlService,
): void {
  registry.register({
    name: 'cgc_list_nodes',
    description: '列出 Tailscale 网内受控 Linux Chrome 节点、实时状态（零视频流/接管中）与分辨率',
    inputSchema: z.object({ group: z.string().optional() }),
    execute: async ({ group }) => service.listNodes(group),
  })

  registry.register({
    name: 'cgc_snapshot',
    description: '抓取单台 Linux 节点的静态 WebP 快照（不开启持续视频流）供视觉定位或状态核验',
    inputSchema: z.object({ nodeId: z.string().min(1) }),
    execute: async ({ nodeId }) => service.captureSnapshot(nodeId),
  })

  registry.register({
    name: 'cgc_uinput_act',
    description: '对单台 Linux 节点的纯净 Chrome 执行 /dev/uinput 拟人化键鼠操作（零 CDP）',
    inputSchema: z.object({
      nodeId: z.string().min(1),
      action: normalizedActionSchema,
    }),
    execute: async ({ nodeId, action }) => service.dispatchInput([nodeId], action),
  })

  registry.register({
    name: 'cgc_broadcast_act',
    description: '按归一化坐标向多台 Linux 节点的纯净 Chrome 并发群控广播 /dev/uinput 硬件输入',
    inputSchema: z.object({
      nodeIds: z.array(z.string().min(1)).min(1),
      action: normalizedActionSchema,
    }),
    execute: async ({ nodeIds, action }) => service.dispatchInput(nodeIds, action),
  })

  registry.register({
    name: 'cgc_ansible_exec',
    description: '通过 Tailscale + ansible-flow-mcp 对 Linux 集群批量执行运维模块或 Playbook',
    inputSchema: z.object({
      groupOrHosts: z.string().min(1),
      playbook: z.string().optional(),
      module: z.string().optional(),
      args: z.record(z.unknown()).optional(),
      checkMode: z.boolean().default(true),
    }),
    execute: async (input) => service.execAnsibleBatch(input),
  })
}
