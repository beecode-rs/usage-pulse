import type { ReactElement } from 'react'

import { useTickingNowMs } from '#src/renderer/src/business/hook/use-ticking-now-ms'
import { sessionPresentationService } from '#src/renderer/src/business/service/session-presentation-service'
import { constant } from '#src/renderer/src/util/constant'
import { type SessionInfo } from '#src/shared/business/model/session-model'

const resolveHostLabel = (params: { session: SessionInfo }): string => {
  const { session } = params

  if (session.hostLabel === undefined) {
    return 'this computer'
  }

  return session.hostLabel
}

const resolveConfirmLabel = (params: { isStopping: boolean }): string => {
  const { isStopping } = params

  if (isStopping) {
    return 'Stopping…'
  }

  return 'Stop session'
}

export const SessionsStuckSessionDialog = (props: {
  errorMessage: string
  isStopping: boolean
  onCancel: () => void
  onConfirm: () => void
  session: SessionInfo
}): ReactElement => {
  const { errorMessage, isStopping, onCancel, onConfirm, session } = props
  const nowMs = useTickingNowMs({ tickIntervalMs: constant.ui.nowTickIntervalMs })
  const inactivityLabel = sessionPresentationService.resolveInactivityLabel({ nowMs, session })
  const sessionTitle = sessionPresentationService.resolveSessionTitle({ session })
  const statusPresentation = sessionPresentationService.resolveStatusPresentation({ status: session.status })

  return (
    <div className="settings-overlay">
      <section className="settings-panel">
        <header className="settings-panel-header">
          <h2 className="settings-panel-title">Stop this session?</h2>
        </header>
        <p className="settings-hint">
          <strong>{sessionTitle}</strong> on {resolveHostLabel({ session })} still shows{' '}
          {statusPresentation.label.toLowerCase()} but has had no activity for {inactivityLabel}. Stop it where it runs?
          OpenCode interrupts the session: its current step is cancelled and a pending question is dismissed.
        </p>
        {errorMessage !== '' && <p className="settings-error">{errorMessage}</p>}
        <div className="settings-dialog-actions">
          <button className="button" disabled={isStopping} onClick={onCancel} type="button">
            Cancel
          </button>
          <button className="button button-danger" disabled={isStopping} onClick={onConfirm} type="button">
            {resolveConfirmLabel({ isStopping })}
          </button>
        </div>
      </section>
    </div>
  )
}
