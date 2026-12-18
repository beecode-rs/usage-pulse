import type { ReactElement } from 'react'

import '#src/renderer/src/ui-component/tracker/work-hours-field.css'
import { TriggerPlannerService } from '#src/renderer/src/business/service/trigger-planner-service'
import { ScheduleDayTimeSelect } from '#src/renderer/src/ui-component/schedule/day-time-select'
import { dayTimeMsUtil } from '#src/renderer/src/util/day-time-ms-util'

export const TrackerWorkHoursField = (props: {
  endMs: number
  onChange: (workHours: { workHoursEndMs: number; workHoursStartMs: number }) => void
  startMs: number
}): ReactElement => {
  const { endMs, onChange, startMs } = props
  const triggerPlannerService = new TriggerPlannerService()

  return (
    <div className="settings-field">
      <span className="settings-field-label">Work hours (local time)</span>
      <div className="tracker-work-hours-range">
        <ScheduleDayTimeSelect
          onChange={(startTime) => {
            onChange({ workHoursEndMs: endMs, workHoursStartMs: dayTimeMsUtil.resolveDayMs(startTime) })
          }}
          time={triggerPlannerService.formatDayMs({ dayMs: startMs })}
        />
        <span className="tracker-work-hours-separator">to</span>
        <ScheduleDayTimeSelect
          onChange={(endTime) => {
            onChange({ workHoursEndMs: dayTimeMsUtil.resolveDayMs(endTime), workHoursStartMs: startMs })
          }}
          time={triggerPlannerService.formatDayMs({ dayMs: endMs })}
        />
      </div>
      <span className="settings-hint">
        The work hours interval applies from the start up to the end on every day, the off hours interval applies the
        rest of the time. A start after the end describes work hours that pass midnight.
      </span>
    </div>
  )
}
