import { math } from '../../host/wasm/module.js'
import { hitLaunch, grainRead, orbitRead } from '../../knf/patch/catalog.js'
import { row, icon, short } from '../fabric/elements.js'
import { ms } from '../fabric/parameter.js'
import { canvas } from '../fabric/plot.js'
import { available } from '../model/assignment.js'
import { sampleExtent } from '../model/material.js'
import { val, param, part, editor, soundingPitch } from '../workspace/context.js'
import { inputButton } from '../workspace/assignments.js'
import { choice, drag, number, pair, plotField } from '../workspace/controls.js'
import { inspectSettings } from '../workspace/model_comparison.js'
import { cutAt, cutDisplay, moveCut } from '../workspace/cut.js'
import { activePlot, live, motion, plotChanges, triggerAge } from '../workspace/live.js'
import { openDrawing } from '../workspace/navigation.js'
import { grainWindow } from './grain.js'
import { orbitDisplay } from './orbit.js'
import { recordingFor, dropRecording, outline, recordingMenu } from './recording.js'
import { hitInput } from './hit_input.js'
import { triggerFields } from './trigger.js'

const granular = (m) => val(m, 'clock') === grainRead
const orbit = (m) => val(m, 'clock') === orbitRead

export function sampleDials(m) {
  if (orbit(m)) {
    const shared = ['seek', 'orbitSpan']
    return { shared, dials: [...shared, 'start', 'end'] }
  }
  if (!granular(m)) {
    const shared = ['start', 'end', 'fade']
    return { shared, dials: shared }
  }
  const gate = val(m, 'gate')
  const shared = ['seek', 'size', gate ? 'skew' : 'speed', 'spray']
  return { shared, dials: [...shared, gate ? 'speed' : 'density', 'spread'] }
}

export function sampleFields(m) {
  const pitch =
    available(editor.session, m, 'pitchSource') &&
    choice(m, 'pitchSource', {
      arrows: false,
      icon: 'down',
      inspect: inspectSettings(m, 'pitchSource')
    })
  return [
    pair(m, 'pitch', 'Tune', true),
    pair(m, 'cents'),
    pair(m, 'root', 'Root', true),
    pair(m, 'track', pitch)
  ]
}

export function grainTrigger(m) {
  if (!granular(m)) return
  const gate = val(m, 'gate')
  if (gate === hitLaunch) return hitInput(m)
  if (gate !== 1) return
  const input = number(m, 'trigger')
  const { button } = inputButton(m, 'trigger', input, 'Trigger')
  return row('grain-trigger', button, input, triggerFields(m))
}

function grainDisplay(m, plot, detail) {
  const owner = part(m.id)
  let view
  const spray = detail && plot.trace('spray-region')
  const home = plot.handle('Position')
  const region = plot.trace('grain-region')
  const grains = plot.trace('grains')
  const draw = plotChanges(
    m,
    ['start', 'end', 'size', 'seek', 'pitch', 'cents', 'root', 'track', 'gate', 'skew', 'spray'],
    (shape, _, { cursor, pitch, frame }) => {
      const a = shape.start / 100
      const b = shape.end / 100
      const at = typeof cursor === 'number' ? cursor : a + ((b - a) * shape.seek) / 100
      const duration = sampleExtent(frame)
      const tuning = shape.pitch + shape.cents * 0.01 + (pitch - shape.root) * shape.track * 0.01
      const length = (shape.size * 2 ** (tuning / 12)) / duration
      if (spray) {
        const radius = Math.min(Math.abs(a - b) * 0.5, shape.spray / duration)
        spray(radius ? grainWindow(a, b, at, radius * 2, 0.5, true) : '')
      }
      const peak = shape.gate ? math.grainPeak(shape.size, shape.skew) : 0.5
      home(at, 0.5)
      region(grainWindow(a, b, at, length, peak))
      plot.text(detail ? 'Position ' + ms(at * duration) : ms(shape.size))
    }
  )
  function paint(info, frame = recordingFor(m)) {
    const pitch = soundingPitch(owner, info)
    const cursor = info?.cursor?.[m.id]
    if (view?.frame !== frame || pitch !== view.pitch || cursor !== view.cursor)
      view = { frame, pitch, cursor }
    draw(info, view)
  }
  activePlot(plot, m, (info) => {
    paint(info)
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
  return (frame) => paint(null, frame)
}

function waveform(m, detail = false) {
  const grains = granular(m)
  const pitched = orbit(m)
  const scan = grains || pitched
  const size = pitched ? 'orbitSpan' : 'size'
  const positionOnly = detail && grains
  const plot = scan
    ? canvas(
        positionOnly
          ? 'Position ↔ · Drag the edges to trim'
          : 'Position ↔ · ' + param(m, size).name + ' ↕',
        'recording granular'
      )
    : canvas('Drag the cut · Cross the ends to reverse', 'recording')
  const { wave, draw } = cutDisplay(plot)
  const show = grains && grainDisplay(m, plot, detail)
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
    if (!scan || a === b) return hit
    const x = q.x * 100
    const at = a + (b - a) * val(m, 'seek') * 0.01
    const near = Math.abs(x - at) * q.w < 800
    // the middle handle stays reachable even at the trim boundaries.
    if (!hit.inner && !(near && Math.abs(q.y - 0.5) < 0.18)) return hit
    const origin = q.ev?.shiftKey || near ? at : x
    return { a, b, key: 'seek', origin, size: param(m, size).fraction() }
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
      state.axis ??= !positionOnly && y > x ? 'size' : 'seek'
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

export function flipCut(m) {
  return icon('Reverse the cut', 'flip', () => {
    const a = val(m, 'start'),
      b = val(m, 'end')
    editor.session.begin('Reverse')
    editor.session.update(m, 'end', a)
    editor.session.update(m, 'start', b)
    editor.session.finish()
  })
}

function takeChooser(m) {
  const select = recordingMenu(m)
  const edit = short('Edit sample', 'Edit', () => openDrawing(m))
  edit.dataset.drawingLink = ''
  const edges = granular(m) ? ['start', 'end', 'fade'].map((k) => pair(m, k)) : []
  return row('take-picker', select, ...edges, flipCut(m), edit)
}

export { waveform as recording, takeChooser }
