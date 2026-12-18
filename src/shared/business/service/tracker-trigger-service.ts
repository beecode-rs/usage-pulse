import { type TrackerConfig } from '#src/shared/business/model/settings-model'
import { type TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import { constant } from '#src/shared/util/constant'

export class TrackerTriggerService {
  isOk(params: { triggerResult?: TrackerTriggerResult }): boolean {
    const { triggerResult } = params

    return triggerResult?.exitCode === 0
  }

  resolveCommand(params: { tracker: TrackerConfig }): string {
    const { tracker } = params
    const { commandTemplate } = constant.trackerTrigger.defaultsByProviderId[tracker.providerId]
    const shellValuesByPlaceholder: Record<string, string> = {
      ['{model}']: this._quoteShellValue({ value: tracker.triggerModel }),
      ['{prompt}']: this._quoteShellValue({ value: tracker.triggerPrompt }),
    }

    return commandTemplate.replace(constant.trackerTrigger.placeholderRegex, (placeholder) => {
      return shellValuesByPlaceholder[placeholder] ?? placeholder
    })
  }

  resolveErrorMessage(params: { triggerResult: TrackerTriggerResult }): string {
    const { triggerResult } = params

    if (triggerResult.exitCode === 0) {
      return ''
    }

    if (triggerResult.isTimedOut) {
      return `Trigger prompt timed out after ${String(constant.trackerTrigger.timeoutMs / 1000)} seconds`
    }

    return this._resolveFailureMessage({ triggerResult })
  }

  protected _quoteShellValue(params: { value: string }): string {
    const { value } = params

    return `'${value.replaceAll("'", "'\\''")}'`
  }

  protected _resolveFailureMessage(params: { triggerResult: TrackerTriggerResult }): string {
    const { triggerResult } = params
    const failureMessage = `Trigger prompt failed (exit ${String(triggerResult.exitCode)})`

    if (triggerResult.output.trim() === '') {
      return failureMessage
    }

    return `${failureMessage}: ${triggerResult.output.trim()}`
  }
}
