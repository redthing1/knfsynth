import { math } from '../../host/wasm/module.js'
import { limits } from '../../knf/patch/catalog.js'
import { number } from '../fabric/controls.js'
import { div, gap, icon, mark, pressed, row, short, span } from '../fabric/elements.js'
import { Parameter, ms } from '../fabric/parameter.js'
import { canvas, wavePath } from '../fabric/plot.js'
import { symbol } from '../fabric/symbols.js'
import { cutView } from '../model/capture.js'
import { hitCuts } from '../model/captured_motion.js'
import { sampleExtent } from '../model/material.js'
import { cycleSteps, meterOf, signature } from '../model/meter.js'
import { tempo } from './context.js'
import { drag } from './controls.js'
import { cutAt, cutDisplay, moveCut } from './cut.js'

function waveform(range, select, tap, hasHits) {
  const { source } = range
  const hint = hasHits ? 'Tap a hit · Drag to trim' : 'Drag the cut · Cross the ends to reverse'
  const plot = canvas(hint, 'recording')
  const { wave, draw } = cutDisplay(plot)
  const playhead = plot.handle('Position', 'locator')
  const whole = cutView(source, 0, 100)
  const outline = wavePath(source.samples, true)
  const time = span('cut-length')
  const zoom = short(
    'Zoom to cut',
    [symbol('zoom'), time],
    () => show(view !== whole),
    'flat cut-zoom'
  )
  let view,
    position = -1

  function cursor(x) {
    position = x
    playhead((x - view.left / 100) / view.scale, 0)
  }

  function show(full = !view || view === whole) {
    const { start, end } = range
    const fit = cutView(source, start, end)
    const frame = full || fit.scale === 1 ? whole : fit
    if (!plot.hasAttribute('data-active') && view !== frame) {
      const { first, width } = frame
      wave(
        frame === whole
          ? outline
          : wavePath(source.samples.subarray(first, first + width + 1), true)
      )
      view = frame
      cursor(position)
      mark(plot, view === whole ? hint : 'Tap to hear · Drag to trim')
    }
    const { left, scale } = view
    draw((start - left) / (100 * scale), (end - left) / (100 * scale))
    time.textContent =
      (start > end ? '← ' : '') + ms((Math.abs(start - end) * sampleExtent(source)) / 100)
    zoom.disabled = view === whole && fit.scale === 1
    pressed(zoom, view !== whole)
    mark(zoom, view !== whole ? 'Show whole take' : 'Zoom to cut')
  }

  drag(
    plot,
    null,
    (q) => {
      const { left, scale } = view
      return {
        ...cutAt(q, (range.start - left) / scale, (range.end - left) / scale),
        start: range.start,
        end: range.end
      }
    },
    (q, hit) => {
      if (!hit.moved) {
        hit.moved = Math.hypot(q.dx * q.w, q.dy * q.h) >= (q.ev.pointerType === 'touch' ? 4 : 2)
        if (!hit.moved) {
          if (q.ev.type === 'pointerup') tap(view === whole ? q : null)
          return
        }
      }
      let { start, end } = hit
      moveCut(q, hit, (side, x) => {
        const at = view.left + view.scale * x
        if (side === 'start') start = at
        else end = at
      })
      select(start, end)
    },
    (cancel, hit) => {
      if (cancel) select(hit.start, hit.end)
    }
  )
  return { plot, cursor, zoom, show }
}

export function takeTrim(range, hearing, stop, seq) {
  const { source } = range
  const hits = hitCuts(source)
  const length = sampleExtent(source)
  const graph = waveform(range, select, tapHit, hits.length)
  const endPoint = (key, name, home) => {
    const p = new Parameter({
      name,
      unit: 'ms',
      max: length,
      initial: (range[key] * length) / 100,
      home,
      format: ms
    })
    p.onValue((p, external) => {
      if (!external)
        select(
          key === 'start' ? (p.value * 100) / length : range.start,
          key === 'end' ? (p.value * 100) / length : range.end
        )
    })
    return p
  }
  const start = endPoint('start', 'Start', 0)
  const end = endPoint('end', 'End', length)
  const hit = hits.length ? short('Last hit', 'Hit', () => playHit(hits.at(-1)), 'flat') : null
  const previous = icon('Previous hit', 'prev', () => playHit(hits[index - 1]))
  const next = icon('Next hit', 'next', () => playHit(hits[index + 1]))
  let index

  function playHit({ start, end }) {
    if (range.start > range.end) select(end, start)
    else select(start, end)
    hearing.play()
  }

  function tapHit(q) {
    if (!q || !hits.length) return hearing.play()
    // The attack is the easy part to aim for, even just to its left.
    const lead = (q.ev.pointerType === 'touch' ? 500 : 200) / q.w
    const here = 100 * q.x
    const index = hits.findLastIndex((h) => h.start <= here)
    const next = hits[index + 1]
    if (
      index < 0 ||
      (next && next.start - here < Math.min(lead, (next.start - hits[index].start) / 3))
    )
      playHit(next)
    else playHit(hits[index])
  }

  function select(a, b) {
    hearing.stop()
    stop()
    range.start = a
    range.end = b
    start.set((a * length) / 100, true)
    end.set((b * length) / 100, true)
    graph.show()
    index = hits.findIndex((h) => h.start === Math.min(a, b) && h.end === Math.max(a, b))
    if (hit) pressed(hit, index >= 0)
    previous.hidden = next.hidden = index < 0
    previous.disabled = index <= 0
    next.disabled = index === hits.length - 1
  }
  select(range.start, range.end)
  // Select an exact length at the end. Drag inside to slide it over a different hit.
  const last = (name, text, duration) => {
    const frames = Math.round(duration * source.rate)
    if (frames >= source.samples.length) return
    const a = 100 * (1 - (frames - 1) / (source.samples.length - 1))
    return short(name, text, () => select(a, 100), 'flat')
  }
  const step = math.stepTime(tempo())
  const bars = meterOf(seq)
  const bar = bars[0]
  const buttons = row(
    'cut-options',
    hearing.button,
    span('cut-source', source.title),
    hit,
    last('Last beat', 'Beat', (step * limits.stepsPerWhole) / bar.unit),
    last(
      'Last bar · ' + signature(bar),
      bars.length > 1 ? signature(bar) : 'Bar',
      step * cycleSteps([bar])
    ),
    short('Whole take', 'All', () => select(0, 100), 'flat')
  )
  const times = row(
    'cut-options',
    number(start),
    gap(),
    previous,
    graph.zoom,
    next,
    gap(),
    number(end)
  )
  const header = div('fx-header take-trim', buttons, graph.plot, times)
  return { header, cursor: graph.cursor }
}
