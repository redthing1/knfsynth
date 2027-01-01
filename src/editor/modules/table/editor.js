import { menu } from '../../fabric/controls.js'
import { $, div, span, row, head, panel, gap, icon, short, mark } from '../../fabric/elements.js'
import { moveFrame } from '../../model/wavetable.js'
import { quickWire } from '../../model/oscillators.js'
import { editor, val, part, betweenFrames } from '../../workspace/context.js'
import { knob, pair, segments } from '../../workspace/controls.js'
import { tap } from '../../workspace/listening.js'
import { live } from '../../workspace/live.js'
import { drawingNumber } from '../drawing.js'
import { pencil } from './pencil.js'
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
  remove,
  setPosition
} from './actions.js'
import { blendControl } from './scan.js'
import { fineTuning, tuning } from '../tuning.js'
import { waveform } from '../waveform.js'

const frame = (m) => frameData(m)[current(m)]

function tools(m, v, wave, transition) {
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
    wave?.zoom,
    gap(),
    shape && row('cycle-shapes', choices),
    wave?.tool,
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
    tools(m, view.v, wave, transition),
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
