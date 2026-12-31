import { menu, number as controlNumber } from '../../fabric/controls.js'
import {
  div,
  row,
  span,
  head,
  panel,
  gap,
  pressed,
  short,
  cmd,
  icon as iconButton
} from '../../fabric/elements.js'
import { Parameter } from '../../fabric/parameter.js'
import { symbol } from '../../fabric/symbols.js'
import { bank } from '../../model/bank.js'
import { notes } from '../../model/notes.js'
import { clamp } from '../../model/patch.js'
import { editor, val } from '../../workspace/context.js'
import { pair, choice, knob, segments } from '../../workspace/controls.js'
import { live, refresh } from '../../workspace/live.js'
import { tap } from '../../workspace/listening.js'
import { say, ask } from '../../workspace/messages.js'
import { into } from '../../workspace/scroll.js'
import { beatMenu } from '../beats.js'
import { drawingNumber } from '../drawing.js'
import { fieldIndex, selectFrame, fieldControls, fieldTime, scanDials } from '../field.js'
import { airPlot } from './air.js'
import { barGraph } from './bars.js'
import { partialCurve } from './curve.js'
import { group } from './group.js'
import { pitchPlot } from './pitch.js'
import { stereo } from './stereo.js'
import { measure, staggerHandles } from './playback.js'
import { spectrumPlot, preview, levelCurve } from './overview.js'
import { regionControls } from './region.js'
import { data, state, index, choose, values } from './state.js'

// Detailed editing borrows the central area. The current pad, playing notes,
// modulation source palette, dock, pins and ordinary workspace stay intact.
function readout(m, label) {
  const info = values[label]
  const input = drawingNumber(
    m,
    {
      name: 'Partial ' + label,
      ...info,
      notes: label === 'Tune' ? notes : undefined,
      alternate: label === 'Tune' ? () => bank.tuning(data(m), index(m), measure(m)) : undefined
    },
    () => info.get(m, index(m)),
    (x, value) => info.set(x, x.points[fieldIndex(m)], index(m), value)
  )
  return row('pair', span('pair-name', label), input)
}

function navigator(m) {
  const n = data(m).group.length
  if (n === 1) return span('', '1')
  const p = new Parameter({
    name: 'Partial number',
    min: 1,
    max: n,
    step: 1,
    initial: index(m) + 1,
    change: (t) => {
      if (index(m) === t.value - 1) return
      choose(m, t.value - 1)
      const target = $('.bank-axis')?.children[t.value - 1]
      if (target) into(target, $('.bank-scroll'), $('.bank-scale').offsetWidth)
    }
  })
  return live(controlNumber(p, { arrows: true }), () => {
    if (!p.editing) p.set(index(m) + 1)
  })
}

function count(m) {
  const s = editor.session
  function set(n) {
    if (n === data(m).group.length) return
    if (!Number.isInteger(n) || n < 1 || n > 128) return say('Choose 1–128 partials')
    s.edit('Resize partial bank', () => s.reshape(m, (x) => bank.resize(x, n)))
  }
  const size = menu(
    'Number of partials',
    () =>
      [8, 16, 24, 32, 42, 64, 96, 128]
        .map((n) => cmd(String(n), () => set(n)))
        .concat(
          cmd('Other…', () =>
            ask('Partials · 1–128', String(data(m).group.length), (t) => set(Number(t)))
          )
        ),
    data(m).group.length + ' partials'
  )
  size.append(symbol('down'))
  return size
}
function travel(m) {
  const n = data(m).points.length
  const title = live(span('frame-index'), (el) => (el.textContent = fieldIndex(m) + 1 + ' / ' + n))
  const step = (d) => selectFrame(m, clamp(fieldIndex(m) + d, 0, n - 1))
  const footer = row(
    'field-foot',
    n > 1 && iconButton('Previous frame', 'left', () => step(-1)),
    title,
    n > 1 && iconButton('Next frame', 'right', () => step(1)),
    gap(),
    fieldControls(m)
  )
  const { mode } = state(m)
  if (mode === 'Group') return div('bank-time', airPlot(m), footer)
  if (mode === 'Tune') return div('bank-time', pitchPlot(m), footer)
  const image = mode === 'Ring' ? spectrumPlot(m, true) : n > 1 ? fieldTime(m) : preview(m)
  if (n > 1 && mode !== 'Ring') staggerHandles(image, m)
  return div('bank-time', image, footer)
}

function curves(m) {
  const lane = (label, plot) => row('partial-lane', span('', label), plot)
  return div(
    'bank-curves',
    lane('Level', levelCurve(m)),
    lane('Phase', partialCurve(m, 'Phase', index, values.Phase))
  )
}

export function bankEditor(m) {
  const x = data(m),
    v = state(m),
    n = x.points.length
  const modes = segments(
    'Edit partials',
    n > 1 ? bank.modes : bank.modes.filter((k) => k !== 'Curves'),
    v.mode,
    (mode) => {
      const rebuild = [v.mode, mode].some((k) => ['Group', 'Curves', 'Ring', 'Tune'].includes(k))
      v.mode = mode
      if (rebuild) editor.redraw.editors()
      else refresh()
    }
  )
  const header = head('bank-toolbar', modes, count(m), gap(), group(m))
  const enabled = live(
    short('Toggle group membership', 'In group', () =>
      editor.session.reshape(m, (x) => {
        const i = index(m)
        x.group[i] = 1 - x.group[i]
      })
    ),
    (el) => pressed(el, !!data(m).group[index(m)])
  )
  const inspect = row(
    'bank-inspect',
    row('pair partial-index', span('pair-name', 'Partial'), navigator(m), tap(m, 'partial')),
    ...Object.keys(values).map((k) => readout(m, k)),
    enabled
  )
  const band = !!val(m, 'window')
  const plot = v.mode === 'Curves' ? curves(m) : barGraph(m)
  const chart = panel(
    'bank-top',
    header,
    band && regionControls(m),
    v.mode === 'Group' ? div('partial-group', plot, stereo(m)) : plot,
    inspect
  )
  const controls = scanDials(m)
  const tuning = div(
    'bank-tuning',
    pair(m, 'pitch', 'Tune', true),
    pair(m, 'cents'),
    !band && controls.includes('follow') && pair(m, 'root', 'Root', true)
  )
  const scan =
    n > 1
      ? div(
          'bank-scan',
          row(
            'scan-clock',
            choice(m, 'clock', { arrows: false }),
            controls.includes('time') && beatMenu(m)
          ),
          row('rotaries', ...controls.map((k) => knob(m, k)))
        )
      : null
  const length = live(knob(m, 'life'), (el) => {
    el.classList.toggle('held', !data(m).rings?.some((t, i) => t && data(m).group[i]))
  })
  const sound = row(
    'bank-sound',
    tuning,
    row('rotaries', knob(m, 'stretch')),
    row(
      'rotaries group-dials',
      knob(m, 'gain'),
      knob(m, 'tune'),
      n > 1 && knob(m, 'stagger'),
      length,
      knob(m, 'air'),
      knob(m, 'airWidth')
    ),
    row('rotaries', knob(m, 'level'))
  )
  return div('bank-editor', chart, panel('bank-base', travel(m), scan, sound))
}
