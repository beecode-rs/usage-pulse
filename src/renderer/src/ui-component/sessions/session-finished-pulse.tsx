import { type CSSProperties, type ReactElement } from 'react'

const resolvePulseStyle = (params: { pulseMs: number }): CSSProperties => {
  const { pulseMs } = params

  return { animationDuration: `${String(pulseMs)}ms` }
}

export const SessionsSessionFinishedPulse = (props: {
  finishedAtMs?: number
  isPulsing: boolean
  pulseMs: number
}): ReactElement | undefined => {
  const { finishedAtMs, isPulsing, pulseMs } = props

  if (!isPulsing) {
    return undefined
  }

  return <span className="session-finished-pulse" key={finishedAtMs} style={resolvePulseStyle({ pulseMs })} />
}
