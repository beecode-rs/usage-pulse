import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import { constant } from '#src/shared/util/constant'

export const usageWindowKindService = {
  resolveKind: (params: { label: string }): UsageWindowKindMapper | undefined => {
    const { label } = params

    return Object.values(UsageWindowKindMapper).find((windowKind) => {
      return constant.usageWindowKind.labels[windowKind] === label
    })
  },

  resolveLabel: (params: { windowKind: UsageWindowKindMapper }): string => {
    const { windowKind } = params

    return constant.usageWindowKind.labels[windowKind]
  },
}
