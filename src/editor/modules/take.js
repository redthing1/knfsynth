import { math } from '../../host/wasm/module.js'
import { grainRead, orbitRead } from '../../knf/patch/catalog.js'
import { row, icon } from '../fabric/elements.js'
import { ms } from '../fabric/parameter.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { sampleExtent } from '../model/material.js'
import { clamp } from '../model/patch.js'
import { val, param, part, editor } from '../workspace/context.js'
import { inputButton } from '../workspace/assignments.js'
import { drag, number, pair, plotField } from '../workspace/controls.js'
import { cutAt, cutDisplay, moveCut } from '../workspace/cut.js'
import { activePlot, live, motion, plotChanges, triggerAge } from '../workspace/live.js'
import { orbitDisplay } from './orbit.js'
import { recordingFor, dropRecording, outline, recordingMenu } from './recording.js'
import { triggerFields } from './trigger.js'

const granular = (m) => val(m, 'clock') === grainRead
const orbit = (m) => val(m, 'clock') === orbitRead

export function sampleDials(m, big) {
  if (orbit(m)) return big ? ['seek', 'orbitSpan', 'start', 'end'] : ['seek', 'orbitSpan']
  if (!granular(m)) return ['start', 'end', 'fade']
  const gate = val(m, 'gate')
  const keys = ['seek', 'size', gate ? 'skew' : 'speed', 'spray']
  if (big) keys.push(gate ? 'speed' : 'density', 'spread')
  return keys
}

export function sampleFields(m, big) {
  const tuning = [pair(m, 'pitch', 'Tune', true), pair(m, 'track')]
  if (big) tuning.splice(1, 0, pair(m, 'cents'), pair(m, 'root', 'Root', true))
  else if (granular(m)) tuning.push(pair(m, ['density', 'speed', 'spread'][val(m, 'gate')]))
  return tuning
}

export function grainTrigger(m) {
  if (!granular(m) || val(m, 'gate') !== 1) return
  const input = number(m, 'trigger')
  const { button } = inputButton(m, 'trigger', input, 'Trigger')
  return row('grain-trigger', button, input, triggerFields(m))
}

// Draw in cut coordinates so a grain crossing either end continues on
// the other side. A window wider than the cut reads the entire recording.
function grainWindow(a, b, at, length, peak) {
  if (a === b) return ''
  const width = length / Math.abs(b - a)
  const offset = (at - a) / (b - a) - width * peak
  const x = (t) => a + (b - a) * t
  if (width >= 1) return 'M' + 360 * a + ' 0H' + 360 * b + 'V100H' + 360 * a + 'Z'
  let path = ''
  for (let lap = Math.floor(offset); lap < offset + width; ++lap) {
    const lo = Math.max(0, (lap - offset) / width)
    const hi = Math.min(1, (lap + 1 - offset) / width)
    let back = ''
    // Sample both sides of the crest, including a very short attack.
    for (let i = 0; i <= 24; ++i) {
      const t = clamp(i < 12 ? (peak * i) / 12 : peak + ((1 - peak) * (i - 12)) / 12, lo, hi)
      const p = x(offset + t * width - lap)
      const phase = t < peak ? t / peak : (1 - t) / (1 - peak)
      const height = 0.47 * Math.sin(Math.PI * 0.5 * phase) ** 2
      path += plotPoint(p, 0.5 - height, i === 0)
      back = plotPoint(p, 0.5 + height, false) + back
    }
    path += back + 'Z'
  }
  return path
}

function grainDisplay(m, plot) {
  const home = plot.handle('Position')
  const region = plot.trace('grain-region')
  const grains = plot.trace('grains')
  const draw = plotChanges(
    m,
    ['start', 'end', 'size', 'seek', 'pitch', 'cents', 'gate', 'skew'],
    (shape, _, cursor) => {
      const a = shape.start / 100
      const b = shape.end / 100
      const at = typeof cursor === 'number' ? cursor : a + ((b - a) * shape.seek) / 100
      const duration = sampleExtent(recordingFor(m))
      const length = (shape.size * 2 ** ((shape.pitch + shape.cents * 0.01) / 12)) / duration
      const peak = shape.gate ? math.grainPeak(shape.size, shape.skew) : 0.5
      home(at, 0.5)
      region(grainWindow(a, b, at, length, peak))
      plot.text(ms(shape.size))
    }
  )
  activePlot(plot, m, (info) => {
    draw(info, info?.cursor?.[m.id])
    const reading = info?.grains?.[m.id]
    let marks = ''
    if (reading) {
      for (let i = 0; i < reading.length; i += 2) {
        const height = 44 * Math.sin(Math.PI * reading[i + 1])
        marks += 'M' + 360 * reading[i] + ' ' + (50 - height) + 'v' + 2 * height
      }
    }
    grains(marks)
  })
  return (frame) => draw(null, frame)
}

function waveform(m) {
  const grains = granular(m)
  const pitched = orbit(m)
  const scan = grains || pitched
  const size = pitched ? 'orbitSpan' : 'size'
  const plot = scan
    ? canvas('Position ↔ · ' + param(m, size).name + ' ↕', 'recording granular')
    : canvas('Drag the cut · Cross the ends to reverse', 'recording')
  const { wave, draw } = cutDisplay(plot)
  const show = grains && grainDisplay(m, plot)
  let prev
  live(plot, () => {
    const frame = recordingFor(m)
    if (frame !== prev) {
      wave(outline(frame))
      prev = frame
    }
    const a = val(m, 'start') * 0.01,
      b = val(m, 'end') * 0.01
    draw(a, b)
    if (show) show(frame)
    else if (!pitched) plot.text((a > b ? '← ' : '') + ms(Math.abs(a - b) * sampleExtent(frame)))
  })
  if (!pitched) {
    const now = plot.handle('Position', 'locator')
    now(-1, 0)
    motion(plot, (info) => {
      const t = triggerAge(info, part(m.id))
      now(t < 0 ? -1 : (info.cursor?.[m.id] ?? -1), 0)
    })
  }
  function locate(q) {
    const a = val(m, 'start'),
      b = val(m, 'end')
    const hit = cutAt(q, a, b)
    if (scan && hit.inner) {
      const x = q.x * 100
      const at = a + (b - a) * val(m, 'seek') * 0.01
      const origin = q.ev?.shiftKey || Math.abs(x - at) * q.w < 700 ? at : x
      return { a, b, key: 'seek', origin, size: param(m, size).fraction() }
    }
    return hit
  }
  plotField(plot, m, (q) => {
    const edge = locate(q)
    return edge.inner ? null : edge.key
  })
  drag(plot, scan ? (grains ? 'Grains' : 'Orbit') : 'Sample boundaries', locate, (q, state) => {
    const { a, b, key } = state
    if (key === 'seek') {
      const x = Math.abs(q.dx * q.w)
      const y = Math.abs(q.dy * q.h)
      if (!state.axis && Math.max(x, y) < 3 && q.ev.type !== 'pointerup') return
      state.axis ??= y > x ? 'size' : 'seek'
      if (state.axis === 'size') {
        const delta = (q.travel('y').dy * q.h) / Math.max(pitched ? 144 : 80, q.h)
        editor.session.update(m, size, param(m, size).at(state.size - delta))
      } else {
        const x = state.origin + q.travel('x').dx * 100
        editor.session.update(m, 'seek', (100 * (x - a)) / (b - a))
      }
      return
    }
    moveCut(q, state, (k, v) => editor.session.update(m, k, v))
  })
  const display = pitched ? orbitDisplay(m, plot) : plot
  dropRecording(display, m)
  return display
}

function takeChooser(m, big) {
  const select = recordingMenu(m)
  const flip = icon('Reverse the cut', 'flip', () => {
    const a = val(m, 'start'),
      b = val(m, 'end')
    editor.session.begin('Reverse')
    editor.session.update(m, 'end', a)
    editor.session.update(m, 'start', b)
    editor.session.finish()
  })
  const edges = granular(m) && big ? ['start', 'end', 'fade'].map((k) => pair(m, k)) : []
  return row('take-picker', select, ...edges, flip)
}

export { waveform as recording, takeChooser }
