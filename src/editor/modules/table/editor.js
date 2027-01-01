import { menu } from '../../fabric/controls.js'
import {
  $,
  div,
  span,
  row,
  head,
  panel,
  gap,
  icon,
  short,
  pressed,
  mark
} from '../../fabric/elements.js'
import { canvas } from '../../fabric/plot.js'
import { openCommands, onContext } from '../../fabric/menu.js'
import { clamp } from '../../model/patch.js'
import { line, moveFrame, smooth, cycleScale } from '../../model/wavetable.js'
import { quickWire } from '../../model/oscillators.js'
import { editor, val, part, betweenFrames } from '../../workspace/context.js'
import { drag, knob, pair, segments } from '../../workspace/controls.js'
import { audioDrop } from '../../workspace/audio_file.js'
import { tap } from '../../workspace/listening.js'
import { live } from '../../workspace/live.js'
import { drawingNumber } from '../drawing.js'
import { cycleTrace } from './spectrum.js'
import { harmonics, harmonicView } from './harmonics.js'
import { transitionEditor } from './between.js'
import { filmstrip } from './frames.js'
import {
  grid,
  currentRow,
  frameData,
  current,
  select,
  replacements,
  frameActions,
  loadCycle,
  transform,
  remove,
  setPosition
} from './actions.js'
import { blendControl } from './scan.js'
import { fineTuning, tuning } from '../tuning.js'
import { waveform } from '../waveform.js'

const frame = (m) => frameData(m)[current(m)]

function pencil(m, v) {
  const plot = canvas('Shift for a line · Alt to rotate', 'cycle-pencil bipolar')
  let scale = 1,
    prior
  const zoom = short(
    'Fit quiet frames',
    '',
    () => {
      v.fullScale = !v.fullScale
      prior = null
      plot.reactive()
    },
    'key cycle-zoom'
  )
  const previous = cycleTrace(plot, 'cycle-guide')
  const next = cycleTrace(plot, 'cycle-guide')
  const draw = cycleTrace(plot)
  const cursor = plot.handle('', 'cycle-cursor')
  cursor(-1, 0)
  const point = (p) => ({
    index: Math.round(p.x * frame(m).samples.length),
    value: clamp((0.5 - p.y) / 0.46, -1, 1)
  })
  drag(
    plot,
    'Draw cycle',
    (p) => ({
      index: current(m),
      original: frame(m).samples.slice(),
      last: point(p),
      shift: p.ev.shiftKey,
      rotate: p.ev.altKey
    }),
    (p, stroke) => {
      const dest = point(p)
      cursor(p.x, p.y)
      editor.session.reshape(m, (frames) => {
        const f = frameData(m, frames)[stroke.index]
        if (stroke.rotate) {
          const { length } = stroke.original
          const offset = Math.round(p.dx * length)
          f.samples = stroke.original.map(
            (_, i) => stroke.original[(((i - offset) % length) + length) % length]
          )
        } else {
          f.samples = (stroke.shift ? stroke.original : f.samples).slice()
          line(f.samples, stroke.last, dest, scale)
          if (!stroke.shift) stroke.last = dest
        }
      })
    },
    () => cursor(-1, 0)
  )
  audioDrop(plot, (file) => loadCycle(m, file))
  onContext(plot, (_, point) => openCommands(plot, 'Frame', frameActions(m), point))
  live(plot, () => {
    const data = frameData(m),
      i = current(m)
    // keep the vertical ruler fixed under the pen, including the two guides.
    if (!plot.hasAttribute('data-active') && prior !== data[i].samples) {
      prior = data[i].samples
      const fit = cycleScale(prior, true)
      scale = v.fullScale ? Math.max(1, fit) : fit
      zoom.hidden = fit >= 1
      if (!zoom.hidden) {
        zoom.textContent = '×' + 1 / scale
        mark(zoom, v.fullScale ? 'Fit quiet frames' : 'Show full scale')
        pressed(zoom, !v.fullScale)
      }
      plot.text(scale > 1.001 ? '±' + scale.toFixed(2) : '')
    }
    previous(data[i - 1]?.samples, scale)
    next(data[i + 1]?.samples, scale)
    draw(data[i].samples, scale)
  })
  return { plot, zoom }
}

function tools(m, v, zoom, transition) {
  const shape = v.mode === 'Wave'
  const modes = ['Wave', 'Harmonics']
  if (frameData(m).length > 1) modes.push('Between')
  const mode = segments(
    'Frame editor',
    modes,
    shape || transition ? v.mode : 'Harmonics',
    (name) => {
      v.mode = name === 'Harmonics' ? 'Level' : name
      editor.redraw.editors()
      const pick = $('.cycle-edit .cycle-tools [aria-checked=true]')
      pick?.focus({ preventScroll: true })
    }
  )
  if (transition) {
    const listen = mark(tap(m, 'frame'), 'Listen to transition · Hold M over the wave to sweep')
    return head(
      'cycle-tools',
      transition.pair,
      transition.at,
      listen,
      mode,
      gap(),
      transition.centre
    )
  }
  const index = span(
    'frame-number',
    span('frame-word', 'Frame '),
    live(span(), (n) => (n.textContent = current(m) + 1)),
    frameData(m).length > 9 && span('frame-total', ' / ' + frameData(m).length)
  )
  const location = drawingNumber(
    m,
    { name: 'Frame position', min: 0, max: 100, unit: '%', digits: 2 },
    () => frame(m).at * 100,
    (frames, value) => moveFrame(frameData(m, frames), current(m), value * 0.01)
  )
  const choices =
    shape &&
    replacements(m).map(({ name, icon: glyph, action }) => icon(name, glyph, action, 'key'))
  const clear = icon('Remove frame', 'minus', () => remove(m))
  clear.disabled = frameData(m).length === 1
  return head(
    'cycle-tools',
    index,
    location,
    tap(m, 'frame'),
    mode,
    zoom,
    gap(),
    shape && row('cycle-shapes', choices),
    shape &&
      short('Smooth selected frame', 'Smooth', () => transform(m, smooth), 'key cycle-smooth'),
    clear,
    menu('Frame actions', () => frameActions(m), '', 'plain')
  )
}

function playback(m) {
  const wire = quickWire(part(m.id), m)
  const multi = grid(m).rows.length > 1
  const aim = short(
    betweenFrames(m) ? 'Set Position to preview' : 'Set Position to selected frame',
    ['Set', span('', ' position')],
    () => setPosition(m),
    'key set-target'
  )
  live(
    aim,
    (b) =>
      (b.disabled =
        Math.abs(val(m, 'seek') - 100 * (betweenFrames(m)?.at ?? frame(m).at)) < 1e-7 &&
        (!multi || Math.abs(val(m, 'row') - grid(m).rows[currentRow(m)].at * 100) < 1e-7))
  )
  const header = head(
    'cycle-tools',
    span('result-name', 'Playback'),
    gap(),
    blendControl(m, true),
    aim
  )
  const tune = row('cycle-tune', tuning(m), pair(m, 'ratio'), fineTuning(m))
  const controls = row(
    'rotaries',
    knob(m, 'seek'),
    multi && knob(m, 'row'),
    knob(m, 'odd'),
    knob(m, 'warp'),
    knob(m, 'phase'),
    wire ? knob(wire, 'depth') : knob(m, 'level')
  )
  const [plot, caption] = waveform(m)
  const result = panel(
    'cycle-result',
    header,
    div('cycle-window', plot, caption),
    blendControl(m),
    tune,
    controls
  )
  plot.attachFields(result, tune)
  return result
}

export function tableEditor(m) {
  select(m, current(m))
  const view = harmonicView(m)
  if (view.v.mode === 'Between' && !betweenFrames(m)) view.v.mode = 'Wave'
  const transition = view.v.mode === 'Between' && transitionEditor(m, view.v)
  const shape = view.v.mode === 'Wave'
  const wave = shape && pencil(m, view.v)
  const edit = panel(
    'cycle-edit',
    tools(m, view.v, wave?.zoom, transition),
    transition ? transition.body : shape ? div('cycle-window', wave.plot) : harmonics(m, view)
  )
  const page = div(
    'cycle-editor',
    panel('cycle-top', filmstrip(m)),
    div(shape || transition ? 'cycle-work' : 'cycle-work spectral', edit, playback(m))
  )
  page.dataset.module = m.id
  return page
}
