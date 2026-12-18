import type { ReactElement } from 'react'

import { constant } from '#src/shared/util/constant'

export const TrackerRefreshIntervalField = (props: {
  hint: string
  label: string
  onChange: (intervalMs: number) => void
  valueMs: number
}): ReactElement => {
  const { hint, label, onChange, valueMs } = props
  const minMinutes = constant.trackerRefreshInterval.minMs / 60_000
  const maxMinutes = constant.trackerRefreshInterval.maxMs / 60_000

  return (
    <label className="settings-field">
      <span className="settings-field-label">{label}</span>
      <input
        className="settings-field-input"
        max={maxMinutes}
        min={minMinutes}
        onChange={(event) => {
          const minutes = Number.parseInt(event.target.value, 10)

          if (!Number.isFinite(minutes)) {
            return
          }

          onChange(Math.min(Math.max(minutes, minMinutes), maxMinutes) * 60_000)
        }}
        type="number"
        value={Math.round(valueMs / 60_000)}
      />
      <span className="settings-hint">
        {hint} Between {String(minMinutes)} and {String(maxMinutes)} minutes.
      </span>
    </label>
  )
}
