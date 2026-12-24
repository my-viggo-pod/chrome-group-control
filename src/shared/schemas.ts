import { z } from 'zod'

export const normalizedPointSchema = z.object({
  nx: z.number().min(0).max(1),
  ny: z.number().min(0).max(1),
})

export const modifierKeySchema = z.enum(['Control', 'Alt', 'Shift', 'Meta'])

export const mouseButtonSchema = z.enum(['left', 'right', 'middle'])

export const normalizedActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('click'),
    target: normalizedPointSchema,
    from: normalizedPointSchema.optional(),
    button: mouseButtonSchema.optional(),
  }),
  z.object({
    type: z.literal('move'),
    target: normalizedPointSchema,
    from: normalizedPointSchema.optional(),
  }),
  z.object({
    type: z.literal('type'),
    text: z.string().min(1),
  }),
  z.object({
    type: z.literal('key'),
    key: z.string().min(1),
    modifiers: z.array(modifierKeySchema).optional(),
  }),
  z.object({
    type: z.literal('hotkey'),
    key: z.string().min(1),
    modifiers: z.array(modifierKeySchema).min(1),
  }),
  z.object({
    type: z.literal('scroll'),
    deltaY: z.number().optional(),
    target: normalizedPointSchema.optional(),
    from: normalizedPointSchema.optional(),
  }),
])

export const nodeIdRequestSchema = z.object({
  nodeId: z.string().min(1),
})

export const broadcastRequestSchema = z.object({
  nodeIds: z.array(z.string().min(1)).min(1),
  action: normalizedActionSchema,
  approved: z.boolean().optional(),
  timeoutMs: z.number().int().positive().max(120_000).optional(),
})

export const ansibleBatchRequestSchema = z.object({
  groupOrHosts: z.string().min(1),
  playbook: z.string().min(1).optional(),
  module: z.string().min(1).optional(),
  args: z.record(z.unknown()).optional(),
  checkMode: z.boolean().optional(),
})

export const glassScreenshotResultSchema = z.union([
  z.string(),
  z.object({
    url: z.string().url().optional(),
    dataUrl: z.string().optional(),
    base64: z.string().optional(),
  }),
])

export type NormalizedPoint = z.infer<typeof normalizedPointSchema>
export type ModifierKey = z.infer<typeof modifierKeySchema>
export type NormalizedInputAction = z.infer<typeof normalizedActionSchema>
export type NodeIdRequest = z.infer<typeof nodeIdRequestSchema>
export type BroadcastRequest = z.infer<typeof broadcastRequestSchema>
export type AnsibleBatchRequest = z.infer<typeof ansibleBatchRequestSchema>
