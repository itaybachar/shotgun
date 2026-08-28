import type { DirectionInput, DirectionResult } from './engine/optimizer'
import type { Friend } from './types'

export interface PlanBundle {
  out: DirectionResult
  ret?: DirectionResult
  outInput: DirectionInput
  retInput?: DirectionInput
  /** Snapshot of the friends the plan was computed for. */
  friends: Friend[]
}

export interface Selections {
  out: Record<string, string>
  ret: Record<string, string>
}
