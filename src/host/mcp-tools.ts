export const MCP_TOOLS = {
  GLASS_SCREENSHOT: 'mcp__glass__screenshot',
  GLASS_POINTER_MOVE: 'mcp__glass__pointer_move',
  GLASS_POINTER_CLICK: 'mcp__glass__pointer_click',
  GLASS_POINTER_SCROLL: 'mcp__glass__pointer_scroll',
  GLASS_KEYBOARD_TYPE: 'mcp__glass__keyboard_type',
  GLASS_KEYBOARD_KEY: 'mcp__glass__keyboard_key',
  GLASS_KEYBOARD_KEY_UP: 'mcp__glass__keyboard_key_up',
  ANSIBLE_RUN_PLAYBOOK: 'mcp__ansible_fleet__run_playbook',
  ANSIBLE_RUN_MODULE: 'mcp__ansible_fleet__run_module',
} as const

export type McpToolName = (typeof MCP_TOOLS)[keyof typeof MCP_TOOLS]

export interface ToolInvoker {
  invoke(toolName: string, args: Record<string, unknown>): Promise<unknown>
}
