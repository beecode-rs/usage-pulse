// Static-markup render tests for TrackerWorkHoursField, the work hours picker of the
// tracker settings. The repo has no DOM test environment, so the structure is pinned
// through renderToStaticMarkup (the label, four selects around a separator and the
// hint) and the change wiring is pinned on the element tree: the start and the end
// time select each report the picked time as the tracker's workHoursStartMs or
// workHoursEndMs and keep the other bound unchanged.

import { type ReactElement, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { ScheduleDayTimeSelect } from '#src/renderer/src/ui-component/schedule/day-time-select'
import { TrackerWorkHoursField } from '#src/renderer/src/ui-component/tracker/work-hours-field'

type RenderedNode = ReactElement | ReactElement[] | string | undefined

type TimeSelectProps = {
  onChange: (time: string) => void
  time: string
}

const tenOClockMs = 10 * 3_600_000
const sixOClockMs = 18 * 3_600_000

const countOccurrences = (params: { haystack: string; needle: string }): number => {
  const { haystack, needle } = params

  return haystack.split(needle).length - 1
}

const collectTimeSelects = (node: RenderedNode): ReactElement[] => {
  if (node === undefined || typeof node === 'string') {
    return []
  }

  if (Array.isArray(node)) {
    return node.flatMap((child) => {
      return collectTimeSelects(child)
    })
  }

  if (node.type === ScheduleDayTimeSelect) {
    return [node]
  }

  return collectTimeSelects((node.props as { children: RenderedNode }).children)
}

const renderField = (params: { endMs: number; startMs: number }): string => {
  const { endMs, startMs } = params

  return renderToStaticMarkup(
    createElement(TrackerWorkHoursField, {
      endMs,
      onChange: () => undefined,
      startMs,
    }),
  )
}

const resolveTimeSelects = (params: {
  endMs: number
  onChange: (workHours: { workHoursEndMs: number; workHoursStartMs: number }) => void
  startMs: number
}): TimeSelectProps[] => {
  const field = TrackerWorkHoursField(params)

  return collectTimeSelects(field).map((timeSelect) => {
    return timeSelect.props as TimeSelectProps
  })
}

describe('TrackerWorkHoursField', () => {
  it('renders the label, four time selects around a separator and the hint', () => {
    const markup = renderField({ endMs: sixOClockMs, startMs: tenOClockMs })

    expect(markup).toContain('<span class="settings-field-label">Work hours (local time)</span>')
    expect(countOccurrences({ haystack: markup, needle: '<select' })).toBe(4)
    expect(markup).toContain('<span class="tracker-work-hours-separator">to</span>')
    expect(markup).toContain('The work hours interval applies')
  })

  it('hands the start and the end to the time selects as HH:mm', () => {
    const timeSelects = resolveTimeSelects({
      endMs: sixOClockMs,
      onChange: () => undefined,
      startMs: tenOClockMs + 30 * 60_000,
    })
    const times = timeSelects.map((timeSelect) => {
      return timeSelect.time
    })

    expect(times).toEqual(['10:30', '18:00'])
  })

  it('reports a moved start as workHoursStartMs and keeps the end', () => {
    const onChange = vi.fn()
    const [startSelect] = resolveTimeSelects({ endMs: sixOClockMs, onChange, startMs: tenOClockMs })

    startSelect?.onChange('09:15')

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith({
      workHoursEndMs: sixOClockMs,
      workHoursStartMs: 9 * 3_600_000 + 15 * 60_000,
    })
  })

  it('reports a moved end as workHoursEndMs and keeps the start', () => {
    const onChange = vi.fn()
    const [, endSelect] = resolveTimeSelects({ endMs: sixOClockMs, onChange, startMs: tenOClockMs })

    endSelect?.onChange('22:00')

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith({ workHoursEndMs: 22 * 3_600_000, workHoursStartMs: tenOClockMs })
  })
})
