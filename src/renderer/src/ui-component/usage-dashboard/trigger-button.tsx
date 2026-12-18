import type { ReactElement } from 'react'

import { ZapIcon } from '#src/renderer/src/ui-component/icon/zap-icon'

export const UsageDashboardTriggerButton = (props: {
  command: string
  isOk: boolean
  isTriggering: boolean
  onClick: () => void
}): ReactElement => {
  const { command, isOk, isTriggering, onClick } = props
  const triggerButtonLabel = 'Send the trigger prompt to open a fresh 5-hour usage window'
  const label = command === '' ? triggerButtonLabel : `${triggerButtonLabel}\n${command}`
  const triggerButtonClassNames = ['provider-card-trigger', isTriggering ? 'is-triggering' : '', isOk ? 'is-ok' : '']
    .filter((className) => {
      return className !== ''
    })
    .join(' ')

  return (
    <button
      aria-label={label}
      className={triggerButtonClassNames}
      disabled={isTriggering}
      onClick={onClick}
      title={label}
      type="button"
    >
      <ZapIcon />
    </button>
  )
}
