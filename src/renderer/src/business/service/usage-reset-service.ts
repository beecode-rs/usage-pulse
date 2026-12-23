import type { UsageSnapshot, UsageWindow } from '#src/shared/business/model/usage-model'

export const usageResetService = {
  resolveLastUsageByTrackerId: (params: {
    lastUsageByTrackerId: Record<string, UsageWindow[]>
    snapshot: UsageSnapshot
  }): Record<string, UsageWindow[]> => {
    const { lastUsageByTrackerId, snapshot } = params

    return Object.fromEntries(
      snapshot.providers.flatMap((provider): [string, UsageWindow[]][] => {
        const usage = provider.usage ?? lastUsageByTrackerId[provider.trackerId]

        if (usage === undefined) {
          return []
        }

        return [[provider.trackerId, usage]]
      }),
    )
  },

  resolveResetTrackerIds: (params: {
    lastUsageByTrackerId: Record<string, UsageWindow[]>
    snapshot: UsageSnapshot
  }): string[] => {
    const { lastUsageByTrackerId, snapshot } = params

    return snapshot.providers
      .filter((provider) => {
        return provider.usage?.some((usageWindow) => {
          const lastUsageWindow = lastUsageByTrackerId[provider.trackerId]?.find((candidate) => {
            return candidate.label === usageWindow.label
          })

          return lastUsageWindow !== undefined && usageWindow.usedPercent < lastUsageWindow.usedPercent
        })
      })
      .map((provider) => {
        return provider.trackerId
      })
  },
}
