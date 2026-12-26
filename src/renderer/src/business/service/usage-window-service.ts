import { constant } from '#src/renderer/src/util/constant'
import { type UsageWindow } from '#src/shared/business/model/usage-model'

type UsageWindowPanes = {
  hasBothPanes: boolean
  quotaWindows: UsageWindow[]
  sessionWindows: UsageWindow[]
  visibleWindows: UsageWindow[]
}

export class UsageWindowService {
  resolveWindowPanes(params: { isQuotaSelected: boolean; usageWindows: UsageWindow[] }): UsageWindowPanes {
    const { isQuotaSelected, usageWindows } = params

    const quotaWindows = this._resolveWindowsByIsQuota({ isQuota: true, usageWindows })
    const sessionWindows = this._resolveWindowsByIsQuota({ isQuota: false, usageWindows })

    return {
      hasBothPanes: quotaWindows.length > 0 && sessionWindows.length > 0,
      quotaWindows,
      sessionWindows,
      visibleWindows: this._resolveVisibleWindows({ isQuotaSelected, quotaWindows, sessionWindows }),
    }
  }

  protected _resolveWindowsByIsQuota(params: { isQuota: boolean; usageWindows: UsageWindow[] }): UsageWindow[] {
    const { isQuota, usageWindows } = params

    return usageWindows.filter((usageWindow) => {
      return this._isQuotaWindow({ label: usageWindow.label }) === isQuota
    })
  }

  protected _resolveVisibleWindows(params: {
    isQuotaSelected: boolean
    quotaWindows: UsageWindow[]
    sessionWindows: UsageWindow[]
  }): UsageWindow[] {
    const { isQuotaSelected, quotaWindows, sessionWindows } = params

    if (isQuotaSelected && quotaWindows.length > 0) {
      return quotaWindows
    }

    if (sessionWindows.length > 0) {
      return sessionWindows
    }

    return quotaWindows
  }

  protected _isQuotaWindow(params: { label: string }): boolean {
    const { label } = params

    return constant.usageMeter.quotaWindowLabels.includes(label)
  }
}
