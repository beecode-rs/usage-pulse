export type TrackerTriggerDefaults = {
  commandTemplate: string
  defaultModel: string
  defaultPrompt: string
}

export type TrackerTriggerResult = {
  durationMs: number
  exitCode: number
  isTimedOut: boolean
  output: string
}
