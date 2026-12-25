import { z } from 'zod'
import { ansibleBatchRequestSchema, normalizedActionSchema } from '../shared/schemas.js'
import type { DshToolService } from '../shared/types.js'
import type { ChromeGroupControlService } from './fleet-service.js'

export type DshToolRegistry = Pick<DshToolService, 'register'>

export function registerFleetTools(
  registry: DshToolRegistry,
  service: ChromeGroupControlService,
): void {
  registry.register({
    name: 'cgc_list_nodes',
    description:
      '列出 Tailscale 网内受控 Linux Chrome 节点、实时状态（零视频流/接管中）与分辨率；可选 refresh=true 刷新 Tailnet 清单',
    inputSchema: z.object({
      group: z.string().optional(),
      refresh: z.boolean().optional(),
    }),
    execute: async ({ group, refresh }) => {
      if (refresh) await service.refreshFleetInventory()
      return service.listNodes(group)
    },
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
    description:
      '按归一化坐标向多台 Linux 节点的纯净 Chrome 并发群控广播 /dev/uinput 硬件输入（受 broadcastRequireApproval 审批门禁保护）',
    inputSchema: z.object({
      nodeIds: z.array(z.string().min(1)).min(1),
      action: normalizedActionSchema,
      approved: z.boolean().optional(),
    }),
    execute: async ({ nodeIds, action, approved }) =>
      service.dispatchInput(nodeIds, action, { approved }),
  })

  registry.register({
    name: 'cgc_ansible_exec',
    description: '通过 Tailscale + ansible-flow-mcp 对 Linux 集群批量执行运维模块或 Playbook',
    inputSchema: ansibleBatchRequestSchema,
    execute: async (input) => service.execAnsibleBatch(input),
  })

  registry.register({
    name: 'cgc_recover_chrome',
    description:
      '通过 Ansible Playbook（chrome-fleet-ops.yml）安全重启并恢复无响应的 Linux Chrome 实例，而非盲点 GUI',
    inputSchema: z.object({
      target: z.string().min(1),
      checkMode: z.boolean().optional(),
    }),
    execute: async ({ target, checkMode }) => service.recoverChromeNode(target, checkMode),
  })
}
