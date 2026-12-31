import { singletonPattern } from '@beecode/msh-util'

import { settingsRepoSingleton } from '#src/main/business/repo/settings-repo-singleton'
import { usageHistoryRepoSingleton } from '#src/main/business/repo/usage-history-repo-singleton'
import { constant } from '#src/main/util/constant'
import { UsageActivityStatus } from '#src/shared/business/enum/usage-activity-status-enum'
import { type UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import {
  type UsageHistoryGroupDetailModel,
  type UsageHistorySampleModel,
} from '#src/shared/business/model/usage-history-model'
import { type ProviderSnapshot, type UsageSnapshot } from '#src/shared/business/model/usage-model'
import { usageWindowKindService } from '#src/shared/business/service/usage-window-kind-service'
import { errorUtil } from '#src/shared/util/error-util'

type RecordParams = { snapshot: UsageSnapshot }

type HistoryParams = { groupIndex: number; trackerId: string; windowKind: UsageWindowKindMapper }

type RecordableProvider = ProviderSnapshot & { fetchedAt: number }

type RecordedSample = UsageHistorySampleModel & { trackerId: string }

export class _UsageHistoryService {
  protected _isRetentionDone = false
  protected _lastRecordedFetchedAtByTrackerId: Record<string, number> = {}
  protected readonly _settingsRepo = settingsRepoSingleton()

  async clearHistory(): Promise<void> {
    // the remembered fetch moments go too, so the next emitted snapshot is recorded at once
    this._lastRecordedFetchedAtByTrackerId = {}
    await usageHistoryRepoSingleton().removeAll()
  }

  async recordFetchedSnapshot(params: RecordParams): Promise<void> {
    try {
      if (!this._isRecordingEnabled()) {
        return
      }

      const { snapshot } = params
      const providers = snapshot.providers.filter((provider) => this._isRecordable(provider))
      const models = providers.flatMap((provider) => this._toSamples(provider))

      if (models.length > 0) {
        providers.forEach((provider) => {
          this._rememberFetchedAt(provider)
        })
        await this._runRetentionOnce()
        await usageHistoryRepoSingleton().createMany({ models })
      }
    } catch (error) {
      // eslint-disable-next-line no-console -- repo has no logger util yet
      console.error(`usage history record failed: ${errorUtil.resolveMessage(error)}`)
    }
  }

  async getHistoryGroup(params: HistoryParams): Promise<UsageHistoryGroupDetailModel> {
    const { groupIndex, trackerId, windowKind } = params
    const frames = await usageHistoryRepoSingleton().findFrames({ trackerId, windowKind })

    if (frames.length === 0) {
      return { groupCount: 0, groupIndex, samples: [] }
    }

    const clampedIndex = Math.min(Math.max(groupIndex, 0), frames.length - 1)
    const group = frames[clampedIndex]

    if (group === undefined) {
      return { groupCount: 0, groupIndex, samples: [] }
    }

    const samples = await usageHistoryRepoSingleton().findManyByFrame({
      trackerId,
      windowEndAt: group.windowEndAt,
      windowKind,
      windowStartAt: group.windowStartAt,
    })

    return { group, groupCount: frames.length, groupIndex: clampedIndex, samples }
  }

  protected _isRecordable(provider: ProviderSnapshot): provider is RecordableProvider {
    const { fetchedAt, remoteServerId, status } = provider

    if (status !== UsageActivityStatus.OK || fetchedAt === undefined || remoteServerId !== undefined) {
      return false
    }

    return this._lastRecordedFetchedAtByTrackerId[provider.trackerId] !== fetchedAt
  }

  protected _isRecordingEnabled(): boolean {
    return this._settingsRepo.fetch().isUsageHistoryEnabled
  }

  protected _rememberFetchedAt(provider: RecordableProvider): void {
    this._lastRecordedFetchedAtByTrackerId[provider.trackerId] = provider.fetchedAt
  }

  protected _toSamples(provider: RecordableProvider): RecordedSample[] {
    const { fetchedAt, trackerId } = provider

    return (provider.usage ?? []).flatMap((window) => {
      const { resetAt, windowMs } = window
      const windowKind = usageWindowKindService.resolveKind({ label: window.label })

      if (resetAt === undefined || windowMs === undefined || windowKind === undefined) {
        return []
      }

      return [
        {
          fetchedAt,
          totalAmount: window.totalAmount,
          trackerId,
          usedAmount: window.usedAmount,
          usedPercent: window.usedPercent,
          windowEndAt: resetAt,
          windowKind,
          windowStartAt: resetAt - windowMs,
        },
      ]
    })
  }

  protected async _runRetentionOnce(): Promise<void> {
    if (this._isRetentionDone) {
      return
    }

    await usageHistoryRepoSingleton().removeOlderThan({
      fetchedAt: Date.now() - constant.usageHistory.retentionDays * 24 * 60 * 60 * 1000,
    })
    this._isRetentionDone = true
  }
}

export const usageHistoryServiceSingleton = singletonPattern((): _UsageHistoryService => {
  return new _UsageHistoryService()
})
