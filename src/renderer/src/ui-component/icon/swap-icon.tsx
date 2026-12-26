import type { ReactElement } from 'react'

import { constant } from '#src/renderer/src/util/constant'

export const SwapIcon = (props: { size?: number }): ReactElement => {
  const { size } = props
  const resolvedSize = size ?? constant.icon.defaultSizePx

  return (
    <svg
      fill="none"
      height={resolvedSize}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
      width={resolvedSize}
    >
      <line x1="3" x2="21" y1="5" y2="5" />
      <polyline points="17 1 21 5 17 9" />
      <line x1="21" x2="3" y1="19" y2="19" />
      <polyline points="7 23 3 19 7 15" />
    </svg>
  )
}
