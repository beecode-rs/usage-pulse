// Static-markup render tests for TrackerRefreshIntervalField, the minutes input the
// tracker settings show for one of the two refresh intervals. The repo has no DOM test
// environment, so the markup is pinned through renderToStaticMarkup (the label, the
// value in whole minutes, the bounds and the hint) and the change wiring is pinned on
// the element tree: typed minutes become milliseconds inside the allowed range, and
// input that is not a number reports nothing.

import { type ReactElement, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { TrackerRefreshIntervalField } from '#src/renderer/src/ui-component/tracker/refresh-interval-field'

type InputChangeEvent = {
  target: {
    value: string
  }
}

const renderField = (params: { hint: string; label: string; valueMs: number }): string => {
  const { hint, label, valueMs } = params

  return renderToStaticMarkup(
    createElement(TrackerRefreshIntervalField, {
      hint,
      label,
      onChange: () => undefined,
      valueMs,
    }),
  )
}

const resolveInputChange = (onChange: (intervalMs: number) => void): ((event: InputChangeEvent) => void) => {
  const field = TrackerRefreshIntervalField({ hint: 'hint', label: 'label', onChange, valueMs: 60_000 })
  const children = (field.props as { children: ReactElement[] }).children
  const input = children[1] as ReactElement<{ onChange: (event: InputChangeEvent) => void }>

  return input.props.onChange
}

describe('TrackerRefreshIntervalField', () => {
  it('renders the label, the value in whole minutes, the bounds and the hint', () => {
    const markup = renderField({
      hint: 'How often this tracker refreshes.',
      label: 'Work hours refresh interval (minutes)',
      valueMs: 900_000,
    })

    expect(markup).toContain('<span class="settings-field-label">Work hours refresh interval (minutes)</span>')
    expect(markup).toContain('type="number"')
    expect(markup).toContain('min="1"')
    expect(markup).toContain('max="60"')
    expect(markup).toContain('value="15"')
    expect(markup).toContain(
      '<span class="settings-hint">How often this tracker refreshes. Between 1 and 60 minutes.</span>',
    )
  })

  it('reports the typed minutes as milliseconds', () => {
    const onChange = vi.fn()

    resolveInputChange(onChange)({ target: { value: '15' } })

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith(900_000)
  })

  it('clamps the typed minutes to the allowed range', () => {
    const onChange = vi.fn()
    const handleInputChange = resolveInputChange(onChange)

    handleInputChange({ target: { value: '0' } })
    handleInputChange({ target: { value: '120' } })

    expect(onChange.mock.calls).toEqual([[60_000], [3_600_000]])
  })

  it('reports nothing for input that is not a number', () => {
    const onChange = vi.fn()

    resolveInputChange(onChange)({ target: { value: '' } })

    expect(onChange).not.toHaveBeenCalled()
  })
})
