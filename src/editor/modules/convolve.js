import { math } from '../../host/wasm/module.js'
import { defs, fields } from '../../knf/patch/catalog.js'
import { icon, pressed, row } from '../fabric/elements.js'
import { resetGesture } from '../fabric/input.js'
import { Parameter, ms } from '../fabric/parameter.js'
import { canvas, fill, wavePath } from '../fabric/plot.js'
import { impulseRange, impulseStart, impulseView } from '../model/capture.js'
import { clamp } from '../model/patch.js'
import { editor } from '../workspace/context.js'
import { drag, dragAxis, pair, plotField, toggle } from '../workspace/controls.js'
import { cutAt, cutDisplay, moveCut } from '../workspace/cut.js'
import { activePlot, live, plotChanges } from '../workspace/live.js'
import { frequencyGrid, probe, responseLine } from './filter/curve.js'
import { dropRecording, outline, recordingFor, recordingMenu } from './recording.js'

function overview(m) {
  const plot = canvas('Tap a hit · Drag to move', 'recording ir-overview')
  plot.wave = plot.trace('take-wave')
  const mark = plot.trace('ir-region')
  plot.select = ({ a, b }) => {
    const x = Math.min(a, b) * 3.6
    const width = Math.max(2, Math.abs(b - a) * 3.6)
    mark('M' + x + ' 0h' + width + 'V100H' + x + 'Z')
  }
  plotField(plot, m, () => 'start')
  drag(
    plot,
    'Move impulse',
    (q) => {
      const frame = recordingFor(m)
      const { a, b } = impulseRange(frame, m)
      const x = q.x * 100
      const near = Math.min(a, b) - 800 / q.w <= x && x <= Math.max(a, b) + 800 / q.w
      return { frame, home: near ? m.start : x }
    },
    (q, state) => {
      if (!state.moved && Math.abs(q.dx * q.w) < 3) {
        if (q.ev.type === 'pointerup')
          editor.session.update(m, 'start', impulseStart(state.frame, q.x, 9 / q.w))
        return
      }
      state.moved = true
      editor.session.update(m, 'start', clamp(state.home + 100 * q.travel('x').dx, 0, 100))
    }
  )
  return plot
}

function cut(m) {
  const whole = overview(m)
  const plot = canvas('Drag the cut · Cross the ends to reverse', 'recording')
  const graphs = row('ir-cut', whole, plot)
  const view = cutDisplay(plot)
  const fade = plot.trace('ir-fade')
  let prev, viewport
  const draw = plotChanges(
    m,
    ['start', 'time', 'pitch', 'fade', 'reverse'],
    (model, rate, frame) => {
      const range = impulseRange(frame, model)
      const zoom =
        plot.hasAttribute('data-active') && viewport ? viewport : impulseView(frame, range)
      const { first, width, left, scale } = zoom
      whole.hidden = scale === 1
      if (prev !== frame && !whole.hidden) whole.wave(outline(frame))
      if (!whole.hidden) whole.select(range)
      if (prev !== frame || first !== viewport?.first || width !== viewport.width) {
        view.wave(
          whole.hidden
            ? outline(frame)
            : wavePath(frame.samples.subarray(first, first + width + 1), true)
        )
        prev = frame
      }
      viewport = zoom
      const a = (range.a - left) / scale
      const b = (range.b - left) / scale
      view.draw(a / 100, b / 100)
      plot.classList.toggle('cut-left', b < 50)
      const end = 3.6 * b
      const d = (3.6 * (a - b) * model.fade) / 300
      const taper = (y) => `M${end + 3 * d} ${y}C${end + 2 * d} ${y} ${end + d} 50 ${end} 50`
      fade(d ? taper(4) + taper(96) : '')
      plot.text((a > b ? '← ' : '') + ms(range.ms / 2 ** (model.pitch / 12)))
    }
  )
  live(graphs, () => draw(null, recordingFor(m)))
  activePlot(graphs, m, (info) => draw(info, recordingFor(m)))
  function locate(q) {
    const frame = recordingFor(m)
    const { a, b } = impulseRange(frame, m)
    const { left, scale } = viewport
    const hit = cutAt(q, (a - left) / scale, (b - left) / scale)
    const handle = hit.key === 'start' ? hit.a : hit.b
    if (Math.abs(100 * q.x - handle) * q.w > 1200) hit.inner = true
    return { ...hit, frame, viewport }
  }
  plotField(plot, m, (q) => (locate(q).inner ? 'start' : 'time'))
  drag(plot, 'Impulse', locate, (q, state) => {
    const { frame, inner, key, viewport } = state
    const { width, reach, left, scale } = viewport
    if (!width) return
    let { a, b } = state
    moveCut(q, state, (side, x) => {
      if (side === 'start') a = x
      else b = x
    })
    const session = editor.session
    if (!inner) {
      const length = (100 * reach) / width
      if (key === 'start') a = clamp(a, b - length, b + length)
      else b = clamp(b, a - length, a + length)
      session.update(m, 'time', (1000 * (1 + Math.abs(b - a) * 0.01 * width)) / frame.rate)
      session.update(m, 'reverse', +(a > b))
    }
    session.update(m, 'start', left + Math.min(a, b) * scale)
  })
  return graphs
}

function spectrum(m) {
  const plot = canvas('Tune ↔ · Trim ↕', 'filter-result')
  const axis = new Parameter(defs.filter.cut)
  plot.trace('gate-line')('M0 40H360')
  const shade = plot.trace('shade')
  const line = plot.trace()
  const inspect = probe(plot, m)
  const draw = plotChanges(m, fields.convolve, (model, rate, recording) => {
    const grid = frequencyGrid(axis, [], rate, 244)
    const { curve } = math.filterStage({ ...model, recording }, grid.hz, 60, rate)
    const d = responseLine(grid, curve)
    line(d)
    shade(fill(d))
    inspect(grid, curve)
  })
  const paint = (info) => {
    if (!plot.hidden) draw(info, recordingFor(m))
  }
  live(plot, () => paint())
  activePlot(plot, m, paint)
  plotField(plot, m, () => 'pitch')
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  return dragAxis(plot, m, 'Colour', 'pitch', 'trim')
}

export function convolve(m) {
  const wave = cut(m)
  const tone = spectrum(m)
  tone.hidden = editor.view.spectrum !== m.id
  wave.hidden = !tone.hidden
  const swap = icon('Frequency response', 'eq', () => {
    wave.hidden = !wave.hidden
    tone.hidden = !wave.hidden
    pressed(swap, wave.hidden)
    const active = wave.hidden ? tone : wave
    active.reactive()
  })
  pressed(swap, wave.hidden)
  for (const graph of [wave, tone]) dropRecording(graph, m)
  const reverse = toggle(m, 'reverse', { icon: 'flip', style: 'icon' })
  return [wave, tone, row('take-picker', recordingMenu(m), reverse, swap, pair(m, 'trim'))]
}
