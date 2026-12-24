export interface LinuxNode {
  id: string
  label: string
  tailscaleHost: string
  glassUrl: string
  width: number
  height: number
  group: string
  ansibleUser?: string
}

export interface HumanInputOptions {
  bezierSteps: number
  jitterPx: number
  keyHoldMinMs: number
  keyHoldMaxMs: number
}

export interface ChromeGroupControlConfig {
  tailscaleTag: string
  maxActiveDecoders: number
  broadcastRequireApproval: boolean
  humanInput: HumanInputOptions
  nodes: LinuxNode[]
}

export type InputActionType = 'click' | 'move' | 'type' | 'key' | 'hotkey' | 'scroll'

export interface NormalizedInputAction {
  type: InputActionType
  /** Normalized X coordinate in [0, 1] */
  nx?: number
  /** Normalized Y coordinate in [0, 1] */
  ny?: number
  /** Current pointer start X in [0, 1] for Bezier path interpolation */
  fromNx?: number
  /** Current pointer start Y in [0, 1] for Bezier path interpolation */
  fromNy?: number
  button?: 'left' | 'right' | 'middle'
  text?: string
  key?: string
  modifiers?: Array<'Control' | 'Alt' | 'Shift' | 'Meta'>
  deltaY?: number
}

export interface NodeDispatchResult {
  nodeId: string
  ok: boolean
  error?: string
  pixelTarget?: { x: number; y: number }
}

export interface AnsibleBatchRequest {
  groupOrHosts: string
  playbook?: string
  module?: string
  args?: Record<string, unknown>
  checkMode?: boolean
}
