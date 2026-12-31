// Static-markup render tests for UsageDashboardHistoryChart, the SVG of the
// usage history dialog. The geometry lives in usageHistoryChartServiceSingleton
// (its own contract), so these only pin what the component draws: the viewBox,
// the grid lines with their 100%, 50% and 0% labels left of the plot, a tick
// under the time axis at the start of every hour (a frame of two days or less)
// or day (a longer frame) inside the frame, with the bare hour or day number
// under it (under every n-th tick once they stand too close), one polyline per
// line of the plot (the real line through the samples, plus a dotted
// is-imaginary line from the frame start onto the first sample and from the
// last sample up to 100 percent at the frame end when no sample sits at that
// edge, the end line colored by the angle it rises at), one point circle per
// sample, one hollow is-imaginary circle per imaginary point, the popup of the
// hovered sample (its time alone when every sample falls on one day, the date
// and the time when they fall on two) and the popup of a hovered time mark (the
// full hour or date its bare number stands for). The test runner has no DOM, so
// a pointer move cannot be dispatched: hover is driven through
// defaultHoveredSampleIndex and defaultHoveredTimeMarkIndex, the initial values
// of the state the pointer handlers set. For the same reason the text of a popup
// is never measured here: a popup box hugs its text in a layout effect that the
// static renderer does not run, so every box in this markup still shows
// fallbackWidthPx, the width it takes before its text is measured. The width
// from a measured text is pinned by the contract of the service.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { UsageDashboardHistoryChart } from '#src/renderer/src/ui-component/usage-dashboard/history-chart'
import { constant } from '#src/renderer/src/util/constant'
import { UsageWindowKindMapper } from '#src/shared/business/enum/usage-window-kind-mapper-enum'
import type { UsageHistorySampleModel } from '#src/shared/business/model/usage-history-model'

const frameEndAt = 3600000
const frameStartAt = 0
const minuteMs = 60000
// A frame from local wall-clock parts (15 January 2026, 09:00 to 10:00), so the popup time does not
// depend on the time zone of the machine that runs the test.
const localFrameStartAt = new Date(2026, 0, 15, 9, 0).getTime()
const localFrameEndAt = localFrameStartAt + 60 * minuteMs
// A frame across midnight (30 December 2026 22:00 to 31 December 2026 03:00), so its samples fall
// on two days.
const twoDayFrameStartAt = new Date(2026, 11, 30, 22, 0).getTime()
const twoDayFrameEndAt = new Date(2026, 11, 31, 3, 0).getTime()
// A three hour frame on the hours (30 December 2026, 20:00 to 23:00), two days or less, so its time
// axis is marked by hours.
const hourMarkFrameStartAt = new Date(2026, 11, 30, 20, 0).getTime()
const hourMarkFrameEndAt = new Date(2026, 11, 30, 23, 0).getTime()
// A three day frame from midnight to midnight (28 to 31 December 2026), above two days, so its time
// axis is marked by days.
const dayMarkFrameStartAt = new Date(2026, 11, 28, 0, 0).getTime()
const dayMarkFrameEndAt = new Date(2026, 11, 31, 0, 0).getTime()
// A frame from a minute before midnight to a minute past five (30 December 2026, 23:59 to 31 December
// 2026, 05:01), so its first mark sits just inside the left edge of the plot and its last just inside the
// right one.
const edgeMarkFrameStartAt = new Date(2026, 11, 30, 23, 59).getTime()
const edgeMarkFrameEndAt = new Date(2026, 11, 31, 5, 1).getTime()
// A month from midnight to midnight (1 to 31 December 2026): its 29 day marks stand 10.6 apart, too close
// for a label under each of them.
const monthFrameStartAt = new Date(2026, 11, 1, 0, 0).getTime()
const monthFrameEndAt = new Date(2026, 11, 31, 0, 0).getTime()

const buildSample = (params: { fetchedAt: number; usedPercent: number }): UsageHistorySampleModel => {
  const { fetchedAt, usedPercent } = params

  return {
    fetchedAt,
    usedPercent,
    windowEndAt: frameEndAt,
    windowKind: UsageWindowKindMapper.FIVE_HOUR_WINDOW,
    windowStartAt: frameStartAt,
  }
}

const renderChart = (params: {
  defaultHoveredSampleIndex?: number
  defaultHoveredTimeMarkIndex?: number
  samples: UsageHistorySampleModel[]
  windowEndAt?: number
  windowStartAt?: number
}): string => {
  const {
    defaultHoveredSampleIndex,
    defaultHoveredTimeMarkIndex,
    samples,
    windowEndAt = frameEndAt,
    windowStartAt = frameStartAt,
  } = params

  return renderToStaticMarkup(
    createElement(UsageDashboardHistoryChart, {
      defaultHoveredSampleIndex,
      defaultHoveredTimeMarkIndex,
      samples,
      windowEndAt,
      windowStartAt,
    }),
  )
}

// The number of elements whose class attribute starts with the given class.
const countClass = (markup: string, className: string): number => {
  return markup.split(`class="${className}`).length - 1
}

const readAttribute = (attributes: string, name: string): string => {
  return new RegExp(`(?:^| )${name}="([^"]*)"`).exec(attributes)?.[1] ?? ''
}

type MarkupText = { attributes: string; label: string; x: number; y: number }

const readTexts = (markup: string): MarkupText[] => {
  return [...markup.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)].map((match) => {
    const attributes = match[1] ?? ''

    return {
      attributes,
      label: match[2] ?? '',
      x: Number(readAttribute(attributes, 'x')),
      y: Number(readAttribute(attributes, 'y')),
    }
  })
}

const readGridLineYs = (markup: string): number[] => {
  return [...markup.matchAll(/<line class="usage-history-chart-grid"([^>]*)><\/line>/g)].map((match) => {
    return Number(readAttribute(match[1] ?? '', 'y1'))
  })
}

// Every polyline in document order, with its class and its points attribute.
const readPolylines = (markup: string): { className: string; points: string }[] => {
  return [...markup.matchAll(/<polyline ([^>]*)><\/polyline>/g)].map((match) => {
    const attributes = match[1] ?? ''

    return { className: readAttribute(attributes, 'class'), points: readAttribute(attributes, 'points') }
  })
}

// Every time mark under the time axis in document order: the x it sits at and the y its tick runs from
// and to. A hovered tick carries is-hovered and is not listed here.
const readTimeMarks = (markup: string): { x: number; y1: number; y2: number }[] => {
  return [...markup.matchAll(/<line class="usage-history-chart-time-mark"([^>]*)><\/line>/g)].map((match) => {
    const attributes = match[1] ?? ''

    return {
      x: Number(readAttribute(attributes, 'x1')),
      y1: Number(readAttribute(attributes, 'y1')),
      y2: Number(readAttribute(attributes, 'y2')),
    }
  })
}

// The label under every labelled time mark in document order: its number, its class and the x and y it
// sits at.
const readTimeMarkLabels = (markup: string): (MarkupText & { className: string })[] => {
  const pattern = /<text class="(usage-history-chart-time-mark-label[^"]*)"([^>]*)>([^<]*)<\/text>/g

  return [...markup.matchAll(pattern)].map((match) => {
    const attributes = match[2] ?? ''

    return {
      attributes,
      className: match[1] ?? '',
      label: match[3] ?? '',
      x: Number(readAttribute(attributes, 'x')),
      y: Number(readAttribute(attributes, 'y')),
    }
  })
}

const readPopupTranslate = (markup: string): { x: number; y: number } => {
  const translate = /transform="translate\(([^ ]*) ([^)]*)\)"/.exec(markup)

  return { x: Number(translate?.[1]), y: Number(translate?.[2]) }
}

// The number of popups of a hovered time mark: the one element whose class attribute holds both the popup
// class and the time mark popup class. countClass with the popup class alone counts the popups of the samples
// only, since their class attribute holds nothing else.
const countTimeMarkPopups = (markup: string): number => {
  return countClass(markup, 'usage-history-chart-popup usage-history-chart-time-mark-popup"')
}

// The popup box drawn at the given width and, when given, the given height.
const popupBoxPattern = (params: { heightPx?: number; widthPx: number }): RegExp => {
  const { heightPx, widthPx } = params
  const heightPattern = heightPx === undefined ? '' : `height="${String(heightPx)}"[^>]*`

  return new RegExp(`<rect class="usage-history-chart-popup-box"[^>]*${heightPattern}width="${String(widthPx)}"`)
}

describe('UsageDashboardHistoryChart [static markup]', () => {
  it('draws the polyline through the service and one point circle per sample for two samples', () => {
    const markup = renderChart({
      samples: [
        buildSample({ fetchedAt: 0, usedPercent: 0 }),
        buildSample({ fetchedAt: frameEndAt, usedPercent: 100 }),
      ],
    })

    expect(markup).toContain('class="usage-history-chart"')
    expect(markup).toContain('viewBox="0 0 360 136"')
    expect(readPolylines(markup)).toEqual([{ className: 'usage-history-chart-line', points: '38,116 356,4' }])
    expect(countClass(markup, 'usage-history-chart-point')).toBe(2)
    expect(markup).not.toContain('is-hovered')
    expect(markup).not.toContain('is-imaginary')
  })

  it('draws one point circle for each of two hundred samples, each at the normal radius', () => {
    const samples = Array.from({ length: 200 }, (_, index) => {
      return buildSample({ fetchedAt: index * 18000, usedPercent: index % 101 })
    })
    const markup = renderChart({ samples })

    expect(countClass(markup, 'usage-history-chart-point')).toBe(200)
    expect(markup.match(/r="2"/g)).toHaveLength(200)
    expect(markup).not.toContain('is-hovered')
    expect(markup).not.toContain('is-imaginary')
  })

  it('draws one point circle for exactly one sample at the frame start, and rises to 100 percent at the frame end', () => {
    const markup = renderChart({ samples: [buildSample({ fetchedAt: 0, usedPercent: 50 })] })

    expect(countClass(markup, 'usage-history-chart-point"')).toBe(1)
    // A line needs two samples, so only the imaginary line to the frame end is drawn. It rises at about
    // 10 degrees, nearly flat, so it is bad: the allowance is used up long before the frame ends.
    expect(readPolylines(markup)).toEqual([
      { className: 'usage-history-chart-line is-imaginary is-bad', points: '38,60 356,4' },
    ])
    expect(countClass(markup, 'usage-history-chart-point is-imaginary')).toBe(1)
  })

  it('bridges a missing frame start and end with dotted imaginary lines that end in imaginary dots', () => {
    const markup = renderChart({
      samples: [
        buildSample({ fetchedAt: 15 * minuteMs, usedPercent: 25 }),
        buildSample({ fetchedAt: 30 * minuteMs, usedPercent: 50 }),
      ],
    })

    // From 0 percent at the frame start up to the first sample, through the samples, then up to 100 percent at
    // the frame end. The end line rises at about 19 degrees, nearly flat, so it is bad.
    expect(readPolylines(markup)).toEqual([
      { className: 'usage-history-chart-line is-imaginary', points: '38,116 117.5,88' },
      { className: 'usage-history-chart-line', points: '117.5,88 197,60' },
      { className: 'usage-history-chart-line is-imaginary is-bad', points: '197,60 356,4' },
    ])
    expect(markup).toMatch(/<circle class="usage-history-chart-point is-imaginary" cx="38" cy="116" r="2"><\/circle>/)
    expect(markup).toMatch(/<circle class="usage-history-chart-point is-imaginary" cx="356" cy="4" r="2"><\/circle>/)
    expect(countClass(markup, 'usage-history-chart-point is-imaginary')).toBe(2)
    expect(countClass(markup, 'usage-history-chart-point"')).toBe(2)
  })

  it('keeps the imaginary end line in the default color when it rises at 30 to 60 degrees', () => {
    const markup = renderChart({
      samples: [
        buildSample({ fetchedAt: 30 * minuteMs, usedPercent: 50 }),
        buildSample({ fetchedAt: 45 * minuteMs, usedPercent: 0 }),
      ],
    })

    // The last sample sits at 0 percent three quarters into the frame, so the end line rises at about 55 degrees.
    expect(readPolylines(markup)).toEqual([
      { className: 'usage-history-chart-line is-imaginary', points: '38,116 197,60' },
      { className: 'usage-history-chart-line', points: '197,60 276.5,116' },
      { className: 'usage-history-chart-line is-imaginary', points: '276.5,116 356,4' },
    ])
    expect(markup).not.toContain('is-bad')
    expect(markup).not.toContain('is-good')
  })

  it('colors the imaginary end line good when it rises at more than 60 degrees', () => {
    const markup = renderChart({
      samples: [
        buildSample({ fetchedAt: 30 * minuteMs, usedPercent: 0 }),
        buildSample({ fetchedAt: 58 * minuteMs, usedPercent: 0 }),
      ],
    })

    // The last sample sits at 0 percent two minutes before the frame end, so the end line rises at about 85
    // degrees, nearly vertical: most of the allowance is left for the rest of the frame.
    expect(readPolylines(markup)).toEqual([
      { className: 'usage-history-chart-line is-imaginary', points: '38,116 197,116' },
      { className: 'usage-history-chart-line', points: '197,116 345.4,116' },
      { className: 'usage-history-chart-line is-imaginary is-good', points: '345.4,116 356,4' },
    ])
    expect(markup).not.toContain('is-bad')
  })

  it('draws no imaginary line or dot for a sample within the edge tolerance of each frame edge', () => {
    const markup = renderChart({
      samples: [
        buildSample({ fetchedAt: 36000, usedPercent: 50 }),
        buildSample({ fetchedAt: frameEndAt - 36000, usedPercent: 75 }),
      ],
    })

    expect(readPolylines(markup)).toEqual([{ className: 'usage-history-chart-line', points: '41.18,60 352.82,32' }])
    expect(markup).not.toContain('is-imaginary')
  })

  it('draws no line and three grid lines for no sample', () => {
    const markup = renderChart({ samples: [] })

    expect(readPolylines(markup)).toEqual([])
    expect(countClass(markup, 'usage-history-chart-grid"')).toBe(3)
    expect(countClass(markup, 'usage-history-chart-point')).toBe(0)
    expect(markup).not.toContain('is-imaginary')
  })

  it('labels the three grid lines 100%, 50% and 0% right-aligned left of the plot', () => {
    const markup = renderChart({ samples: [buildSample({ fetchedAt: 0, usedPercent: 50 })] })
    const gridLabels = readTexts(markup).filter((text) => {
      return text.attributes.includes('class="usage-history-chart-grid-label"')
    })
    const gridLineYs = readGridLineYs(markup)
    const { heightPx, widthPx } = constant.usageHistory.chart

    expect(gridLabels.map((gridLabel) => gridLabel.label)).toEqual(['100%', '50%', '0%'])
    expect(gridLineYs).toEqual([4, 60, 116])
    gridLabels.forEach((gridLabel, index) => {
      // On its own line, inside the viewBox, and ending before the plot box starts, so neither the
      // line nor a point can run through the text.
      expect(gridLabel.attributes).toContain('text-anchor="end"')
      expect(gridLabel.y).toBe(gridLineYs[index])
      expect(gridLabel.x).toBeGreaterThanOrEqual(0)
      expect(gridLabel.x).toBeLessThan(38)
      expect(gridLabel.x).toBeLessThanOrEqual(widthPx)
      expect(gridLabel.y).toBeGreaterThanOrEqual(0)
      expect(gridLabel.y).toBeLessThanOrEqual(heightPx)
    })
  })

  it('marks the start of every hour under the time axis for a frame of two days or less, each with its hour', () => {
    const markup = renderChart({
      samples: [buildSample({ fetchedAt: hourMarkFrameStartAt, usedPercent: 50 })],
      windowEndAt: hourMarkFrameEndAt,
      windowStartAt: hourMarkFrameStartAt,
    })

    // The hour starts inside the frame, one and two hours in, each a 4 px tick under the bottom edge of the plot
    // box. The hours on the two edges of the frame are not marked.
    expect(readTimeMarks(markup)).toEqual([
      { x: 144, y1: 116, y2: 120 },
      { x: 250, y1: 116, y2: 120 },
    ])
    expect(markup).toContain('<line class="usage-history-chart-time-mark" x1="144" x2="144" y1="116" y2="120"></line>')
    // Under each tick its bare hour, centered on the tick, in the band below the ticks.
    const labels = readTimeMarkLabels(markup)

    expect(labels.map((label) => [label.label, label.x, label.y])).toEqual([
      ['21', 144, 126],
      ['22', 250, 126],
    ])
    labels.forEach((label) => {
      expect(label.className).toBe('usage-history-chart-time-mark-label')
      expect(label.attributes).toContain('text-anchor="middle"')
      expect(label.y).toBeGreaterThanOrEqual(120)
      expect(label.y).toBeLessThanOrEqual(constant.usageHistory.chart.heightPx)
    })
  })

  it('marks the start of every day under the time axis for a frame longer than two days, each with its day', () => {
    const markup = renderChart({
      samples: [buildSample({ fetchedAt: dayMarkFrameStartAt, usedPercent: 50 })],
      windowEndAt: dayMarkFrameEndAt,
      windowStartAt: dayMarkFrameStartAt,
    })

    // The midnights inside the frame, one and two days in. The midnights on the two edges are not marked.
    expect(readTimeMarks(markup)).toEqual([
      { x: 144, y1: 116, y2: 120 },
      { x: 250, y1: 116, y2: 120 },
    ])
    expect(readTimeMarkLabels(markup).map((label) => [label.label, label.x, label.y])).toEqual([
      ['29', 144, 126],
      ['30', 250, 126],
    ])
  })

  it('labels only every second mark when the marks stand too close together', () => {
    const markup = renderChart({
      samples: [buildSample({ fetchedAt: monthFrameStartAt, usedPercent: 50 })],
      windowEndAt: monthFrameEndAt,
      windowStartAt: monthFrameStartAt,
    })
    const marks = readTimeMarks(markup)
    const labels = readTimeMarkLabels(markup)

    // Every day of the month keeps its tick, the odd ones keep a label too: the even days of the month.
    expect(marks).toHaveLength(29)
    expect(labels.map((label) => label.label)).toEqual([
      '2',
      '4',
      '6',
      '8',
      '10',
      '12',
      '14',
      '16',
      '18',
      '20',
      '22',
      '24',
      '26',
      '28',
      '30',
    ])
    labels.forEach((label, index) => {
      // Centered under the tick it belongs to.
      expect(label.x).toBe(marks[index * 2]?.x)
    })
  })

  it('renders no popup and no highlighted tick without a hovered sample or time mark', () => {
    const samples = [
      buildSample({ fetchedAt: 0, usedPercent: 10 }),
      buildSample({ fetchedAt: frameEndAt, usedPercent: 90 }),
    ]
    const markup = renderChart({
      samples,
      windowEndAt: hourMarkFrameEndAt,
      windowStartAt: hourMarkFrameStartAt,
    })

    expect(countClass(markup, 'usage-history-chart-popup"')).toBe(0)
    expect(countTimeMarkPopups(markup)).toBe(0)
    expect(markup).not.toContain('is-hovered')
  })

  it('renders no popup and no highlighted tick for a hovered mark index the marks do not hold', () => {
    const markup = renderChart({
      defaultHoveredTimeMarkIndex: 5,
      samples: [buildSample({ fetchedAt: hourMarkFrameStartAt, usedPercent: 50 })],
      windowEndAt: hourMarkFrameEndAt,
      windowStartAt: hourMarkFrameStartAt,
    })

    expect(countTimeMarkPopups(markup)).toBe(0)
    expect(markup).not.toContain('is-hovered')
  })

  it('renders the popup of the hovered time mark with its hour alone, and highlights its tick and label', () => {
    const markup = renderChart({
      defaultHoveredTimeMarkIndex: 0,
      samples: [buildSample({ fetchedAt: hourMarkFrameStartAt, usedPercent: 50 })],
      windowEndAt: hourMarkFrameEndAt,
      windowStartAt: hourMarkFrameStartAt,
    })

    expect(countTimeMarkPopups(markup)).toBe(1)
    expect(markup).toContain('class="usage-history-chart-popup-time"')
    expect(markup).toContain('>21:00</text>')
    expect(markup).toMatch(
      popupBoxPattern({
        heightPx: constant.usageHistory.chart.popup.timeMarkHeightPx,
        widthPx: constant.usageHistory.chart.popup.fallbackWidthPx,
      }),
    )
    // Centered above the tick, one line high.
    expect(readPopupTranslate(markup)).toEqual({ x: 120, y: 90 })
    // The hovered tick and its number stand out; the other mark stays as it is, and no sample is highlighted.
    expect(markup).toContain(
      '<line class="usage-history-chart-time-mark is-hovered" x1="144" x2="144" y1="116" y2="120"></line>',
    )
    expect(markup).toContain('class="usage-history-chart-time-mark-label is-hovered"')
    expect(markup).toContain('<line class="usage-history-chart-time-mark" x1="250" x2="250" y1="116" y2="120"></line>')
    expect(countClass(markup, 'usage-history-chart-popup"')).toBe(0)
    expect(markup).not.toContain('usage-history-chart-point is-hovered')
  })

  it('renders the date in the popup of a hovered day mark', () => {
    const markup = renderChart({
      defaultHoveredTimeMarkIndex: 1,
      samples: [buildSample({ fetchedAt: dayMarkFrameStartAt, usedPercent: 50 })],
      windowEndAt: dayMarkFrameEndAt,
      windowStartAt: dayMarkFrameStartAt,
    })

    expect(countTimeMarkPopups(markup)).toBe(1)
    expect(markup).toContain('>2026-12-30</text>')
    expect(markup).toMatch(popupBoxPattern({ widthPx: constant.usageHistory.chart.popup.fallbackWidthPx }))
    // Centered above the tick at x 250.
    expect(readPopupTranslate(markup)).toEqual({ x: 226, y: 90 })
  })

  it('renders the date and the hour in the popup of an hour mark once the frame spans two days', () => {
    const markup = renderChart({
      defaultHoveredTimeMarkIndex: 1,
      samples: [buildSample({ fetchedAt: twoDayFrameStartAt, usedPercent: 50 })],
      windowEndAt: twoDayFrameEndAt,
      windowStartAt: twoDayFrameStartAt,
    })

    // 23, 0, 1 and 2 under the ticks: the bare numbers say nothing about the day, the popup does.
    expect(readTimeMarkLabels(markup).map((label) => label.label)).toEqual(['23', '0', '1', '2'])
    expect(countTimeMarkPopups(markup)).toBe(1)
    expect(markup).toContain('>2026-12-31 00:00</text>')
    expect(markup).toMatch(popupBoxPattern({ widthPx: constant.usageHistory.chart.popup.fallbackWidthPx }))
  })

  it('keeps the popup of a time mark inside the viewBox for marks on the edges of the plot', () => {
    const { heightPx, popup, widthPx } = constant.usageHistory.chart
    const { fallbackWidthPx } = popup
    const frame = {
      samples: [buildSample({ fetchedAt: edgeMarkFrameStartAt, usedPercent: 50 })],
      windowEndAt: edgeMarkFrameEndAt,
      windowStartAt: edgeMarkFrameStartAt,
    }
    const marks = readTimeMarks(renderChart(frame))

    // Six hour marks from just inside the left edge to just inside the right one.
    expect(marks).toHaveLength(6)
    expect(marks[0]?.x).toBeLessThan(45)
    expect(marks[5]?.x).toBeGreaterThan(350)
    ;[0, 5].forEach((defaultHoveredTimeMarkIndex) => {
      const markup = renderChart({ ...frame, defaultHoveredTimeMarkIndex })
      const translate = readPopupTranslate(markup)

      expect(countTimeMarkPopups(markup)).toBe(1)
      expect(markup).toMatch(popupBoxPattern({ widthPx: fallbackWidthPx }))
      expect(translate.x).toBeGreaterThanOrEqual(0)
      expect(translate.x + fallbackWidthPx).toBeLessThanOrEqual(widthPx)
      expect(translate.y).toBeGreaterThanOrEqual(0)
      expect(translate.y + popup.timeMarkHeightPx).toBeLessThanOrEqual(heightPx)
    })
  })

  it('renders no popup and no highlighted point for a hovered index the samples do not hold', () => {
    const markup = renderChart({
      defaultHoveredSampleIndex: 5,
      samples: [buildSample({ fetchedAt: 0, usedPercent: 10 })],
    })

    expect(countClass(markup, 'usage-history-chart-popup"')).toBe(0)
    expect(markup).not.toContain('is-hovered')
  })

  it('renders the popup of the hovered sample with its percent and 24-hour time, and highlights its point', () => {
    const samples = [
      buildSample({ fetchedAt: localFrameStartAt, usedPercent: 0 }),
      buildSample({ fetchedAt: localFrameStartAt + 30 * minuteMs, usedPercent: 63 }),
      buildSample({ fetchedAt: localFrameEndAt, usedPercent: 100 }),
    ]
    const markup = renderChart({
      defaultHoveredSampleIndex: 1,
      samples,
      windowEndAt: localFrameEndAt,
      windowStartAt: localFrameStartAt,
    })

    expect(countClass(markup, 'usage-history-chart-popup"')).toBe(1)
    expect(markup).toContain('class="usage-history-chart-popup-percent"')
    expect(markup).toContain('>63%</text>')
    expect(markup).toContain('class="usage-history-chart-popup-time"')
    expect(markup).toContain('>09:30</text>')
    expect(markup).toMatch(popupBoxPattern({ widthPx: constant.usageHistory.chart.popup.fallbackWidthPx }))
    expect(countClass(markup, 'usage-history-chart-point is-hovered')).toBe(1)
    expect(countClass(markup, 'usage-history-chart-point"')).toBe(2)
    expect(markup).toMatch(/<circle class="usage-history-chart-point is-hovered" [^>]*r="3"><\/circle>/)
    expect(markup.match(/r="2"/g)).toHaveLength(2)
  })

  it('renders the date and the time in the popup when the samples fall on two days', () => {
    const samples = [
      buildSample({ fetchedAt: twoDayFrameStartAt, usedPercent: 10 }),
      buildSample({ fetchedAt: twoDayFrameEndAt, usedPercent: 90 }),
    ]
    const markup = renderChart({
      defaultHoveredSampleIndex: 1,
      samples,
      windowEndAt: twoDayFrameEndAt,
      windowStartAt: twoDayFrameStartAt,
    })

    expect(countClass(markup, 'usage-history-chart-popup"')).toBe(1)
    expect(markup).toContain('class="usage-history-chart-popup-time"')
    expect(markup).toContain('>2026-12-31 03:00</text>')
    expect(markup).toMatch(popupBoxPattern({ widthPx: constant.usageHistory.chart.popup.fallbackWidthPx }))
  })

  it('keeps the popup inside the viewBox for a hovered point on the edges, with and without a date', () => {
    const { heightPx, popup, widthPx } = constant.usageHistory.chart
    const { fallbackWidthPx } = popup
    const frames = [
      {
        samples: [
          buildSample({ fetchedAt: localFrameStartAt, usedPercent: 0 }),
          buildSample({ fetchedAt: localFrameEndAt, usedPercent: 100 }),
        ],
        windowEndAt: localFrameEndAt,
        windowStartAt: localFrameStartAt,
      },
      {
        samples: [
          buildSample({ fetchedAt: twoDayFrameStartAt, usedPercent: 0 }),
          buildSample({ fetchedAt: twoDayFrameEndAt, usedPercent: 100 }),
        ],
        windowEndAt: twoDayFrameEndAt,
        windowStartAt: twoDayFrameStartAt,
      },
    ]
    frames.forEach((frame) => {
      // The box stays inside the viewBox on both edges, whatever its text.
      ;[0, 1].forEach((defaultHoveredSampleIndex) => {
        const markup = renderChart({
          defaultHoveredSampleIndex,
          samples: frame.samples,
          windowEndAt: frame.windowEndAt,
          windowStartAt: frame.windowStartAt,
        })
        const translate = readPopupTranslate(markup)

        expect(markup).toMatch(popupBoxPattern({ widthPx: fallbackWidthPx }))
        expect(translate.x).toBeGreaterThanOrEqual(0)
        expect(translate.x + fallbackWidthPx).toBeLessThanOrEqual(widthPx)
        expect(translate.y).toBeGreaterThanOrEqual(0)
        expect(translate.y + popup.heightPx).toBeLessThanOrEqual(heightPx)
      })
    })
  })

  it('draws the box of both popups at the fallback width, since a static render never measures their text', () => {
    const { fallbackWidthPx, heightPx, timeMarkHeightPx } = constant.usageHistory.chart.popup
    const frame = {
      samples: [buildSample({ fetchedAt: hourMarkFrameStartAt, usedPercent: 50 })],
      windowEndAt: hourMarkFrameEndAt,
      windowStartAt: hourMarkFrameStartAt,
    }
    const sampleMarkup = renderChart({ ...frame, defaultHoveredSampleIndex: 0 })
    const timeMarkMarkup = renderChart({ ...frame, defaultHoveredTimeMarkIndex: 0 })

    expect(sampleMarkup).toMatch(popupBoxPattern({ heightPx, widthPx: fallbackWidthPx }))
    expect(timeMarkMarkup).toMatch(popupBoxPattern({ heightPx: timeMarkHeightPx, widthPx: fallbackWidthPx }))
  })
})
