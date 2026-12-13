export const refreshProgressService = {
  resolvePercent: (params: {
    isAutoRefreshPaused?: boolean
    nextRefreshAt?: number
    nowMs: number
    refreshIntervalMs?: number
  }): number | undefined => {
    const { isAutoRefreshPaused, nextRefreshAt, nowMs, refreshIntervalMs } = params

    if (
      isAutoRefreshPaused ||
      nextRefreshAt === undefined ||
      refreshIntervalMs === undefined ||
      refreshIntervalMs <= 0
    ) {
      return undefined
    }

    const remainingMs = Math.max(0, nextRefreshAt - nowMs)
    const elapsedMs = refreshIntervalMs - remainingMs

    return Math.min(100, Math.max(0, (elapsedMs / refreshIntervalMs) * 100))
  },
}
