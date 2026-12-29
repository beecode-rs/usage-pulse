import { z } from 'zod'

import { clampedPercentSchema } from '#src/main/business/schema/usage-provider-schema'
import { TriggerCommandService } from '#src/main/business/service/trigger-command-service'
import { type UsageProvider } from '#src/main/business/service/usage-provider/index'
import { httpUtil } from '#src/main/util/http-util'
import { objectUtil } from '#src/main/util/object-util'
import { validationUtil } from '#src/main/util/validation-util'
import { ProviderIdMapper } from '#src/shared/business/enum/provider-id-mapper-enum'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import type { TrackerConfig } from '#src/shared/business/model/settings-model'
import type { TrackerTriggerResult } from '#src/shared/business/model/tracker-trigger-model'
import type { UsageWindow } from '#src/shared/business/model/usage-model'
import { TrackerTriggerService } from '#src/shared/business/service/tracker-trigger-service'
import { constant } from '#src/shared/util/constant'

const resetsAtSchema = z
  .union([z.string(), z.number()])
  .optional()
  .transform((value) => {
    if (value === undefined) {
      return undefined
    }

    const resetDate = new Date(value)

    if (Number.isNaN(resetDate.getTime())) {
      return undefined
    }

    return resetDate.getTime()
  })
  .catch(undefined)

const usageSectionSchema = z.object({
  // eslint-disable-next-line @typescript-eslint/naming-convention -- anthropic api field name
  resets_at: resetsAtSchema,
  utilization: clampedPercentSchema,
})

const usageResponseSchema = z.object({
  // eslint-disable-next-line @typescript-eslint/naming-convention -- anthropic api field name
  five_hour: usageSectionSchema.optional().catch(undefined),
  // eslint-disable-next-line @typescript-eslint/naming-convention -- anthropic api field name
  seven_day: usageSectionSchema.optional().catch(undefined),
})

export class UsageProviderClaude implements UsageProvider {
  protected readonly _triggerCommandService = new TriggerCommandService()
  protected readonly _trackerTriggerService = new TrackerTriggerService()
  protected readonly _usageUrl = 'https://api.anthropic.com/api/oauth/usage'

  getProviderId(): ProviderIdMapper {
    return ProviderIdMapper.CLAUDE
  }

  async fetchUsage(params: { accessToken: string }): Promise<UsageWindow[]> {
    const { accessToken } = params
    const rawUsage = await httpUtil.fetchJson({
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${accessToken}`,
      },
      url: this._usageUrl,
    })
    const usageResponse = this._parseUsageResponse({ raw: rawUsage })

    return this._buildWindows({ usageResponse })
  }

  async triggerWindow(params: { tracker: TrackerConfig }): Promise<TrackerTriggerResult> {
    const { tracker } = params

    return await this._triggerCommandService.run({
      command: this._trackerTriggerService.resolveCommand({ tracker }),
      timeoutMs: constant.trackerTrigger.timeoutMs,
    })
  }

  protected _parseUsageResponse(params: { raw: unknown }): z.infer<typeof usageResponseSchema> {
    const { raw } = params
    const rootRecord = objectUtil.asRecord(raw)

    if (rootRecord === undefined) {
      throw new Error('Claude usage response is not a JSON object')
    }

    return validationUtil.parse(rootRecord, usageResponseSchema)
  }

  protected _buildWindows(params: { usageResponse: z.infer<typeof usageResponseSchema> }): UsageWindow[] {
    const { usageResponse } = params
    const fiveHourWindow = this._buildWindow({
      label: constant.usageWindowKind.labels[UsageWindowKindMapper.FIVE_HOUR_WINDOW],
      section: usageResponse.five_hour,
      windowMs: constant.fiveHourWindowMs,
    })

    if (fiveHourWindow === undefined) {
      throw new Error("Claude usage response is missing the 'five_hour' section")
    }

    const windows: UsageWindow[] = [fiveHourWindow]
    const weeklyWindow = this._buildWindow({
      label: constant.usageWindowKind.labels[UsageWindowKindMapper.WEEKLY_LIMIT],
      section: usageResponse.seven_day,
      windowMs: constant.sevenDayWindowMs,
    })

    if (weeklyWindow !== undefined) {
      windows.push(weeklyWindow)
    }

    return windows
  }

  protected _buildWindow(params: {
    label: string
    section?: z.infer<typeof usageSectionSchema>
    windowMs: number
  }): UsageWindow | undefined {
    const { label, section, windowMs } = params

    if (section?.utilization === undefined) {
      return undefined
    }

    if (section.resets_at === undefined) {
      return { label, usedPercent: section.utilization, windowMs }
    }

    return { label, resetAt: section.resets_at, usedPercent: section.utilization, windowMs }
  }
}
