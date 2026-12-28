import { limits } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { div, span, row, head, panel, gap, icon, short } from '../fabric/elements.js'
import { canvas } from '../fabric/plot.js'
import { openCommands, onContext } from '../fabric/menu.js'
import { clamp } from '../model/patch.js'
import { shapes, cycle, line, moveFrame, smooth } from '../model/wavetable.js'
import { editor, val } from '../workspace/context.js'
import { drag, knob, pair } from '../workspace/controls.js'
import { audioDrop } from '../workspace/audio_file.js'
import { tap } from '../workspace/listening.js'
import { live } from '../workspace/live.js'
import { drawingNumber } from './drawing.js'
import { cyclePath, filmstrip } from './cycle_strip.js'
import {
  frameData,
  current,
  select,
  frameActions,
  loadCycle,
  transform,
  remove,
  setPosition
} from './table_actions.js'
import { waveform } from './waveform.js'

const frame = (m) => frameData(m)[current(m)]
const length = limits.cycleSamples

function pencil(m) {
  const plot = canvas(
    'Draw a cycle · Shift for a line · Alt to rotate · Drop one cycle',
    'cycle-pencil bipolar'
  )
  const previous = plot.trace('cycle-guide')
  const next = plot.trace('cycle-guide')
  const draw = plot.trace()
  const cursor = plot.handle('', 'cycle-cursor')
  cursor(-1, 0)
  const point = (p) => ({
    index: Math.round(p.x * length),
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
        const f = frames[stroke.index]
        if (stroke.rotate) {
          const offset = Math.round(p.dx * length)
          f.samples = stroke.original.map(
            (_, i) => stroke.original[(((i - offset) % length) + length) % length]
          )
        } else {
          if (stroke.shift) f.samples = stroke.original.slice()
          line(f.samples, stroke.last, dest)
          if (!stroke.shift) stroke.last = dest
        }
      })
    },
    () => cursor(-1, 0)
  )
  audioDrop(plot, (file) => loadCycle(m, file))
  onContext(plot, (_, point) => openCommands(plot, 'Frame', frameActions(m), point))
  return live(plot, () => {
    const data = frameData(m),
      i = current(m)
    previous(i ? cyclePath(data[i - 1].samples) : '')
    next(data[i + 1] ? cyclePath(data[i + 1].samples) : '')
    draw(cyclePath(data[i].samples))
  })
}

function tools(m) {
  const index = span(
    'frame-number',
    span('frame-word', 'Frame '),
    live(span(), (n) => (n.textContent = current(m) + 1))
  )
  const location = drawingNumber(
    m,
    { name: 'Frame position', min: 0, max: 100, unit: '%', digits: 2 },
    () => frame(m).at * 100,
    (frames, value) => moveFrame(frames, current(m), value * 0.01)
  )
  const choices = Object.keys(shapes).map((name) =>
    icon('Replace with ' + name, name.toLowerCase(), () => transform(m, () => cycle(name)), 'key')
  )
  const clear = icon('Remove frame', 'minus', () => remove(m))
  clear.disabled = frameData(m).length === 1
  return head(
    'cycle-tools',
    index,
    location,
    tap(m, 'frame'),
    gap(),
    row('cycle-shapes', choices),
    short('Smooth selected frame', 'Smooth', () => transform(m, smooth), 'key cycle-smooth'),
    clear,
    menu('Frame actions', () => frameActions(m), '', 'plain')
  )
}

function playback(m) {
  const aim = short('Set Position to selected frame', 'Set position', () => setPosition(m))
  live(aim, (b) => (b.disabled = Math.abs(val(m, 'seek') - 100 * frame(m).at) < 1e-7))
  const header = head('cycle-tools', span('result-name', 'Oscillator'), gap(), aim)
  const tune = row('cycle-tune', pair(m, 'pitch', 'Tune', true), pair(m, 'cents'), pair(m, 'ratio'))
  const controls = row(
    'rotaries',
    knob(m, 'seek'),
    knob(m, 'warp'),
    knob(m, 'phase'),
    knob(m, 'width'),
    knob(m, m.to ? 'depth' : 'level')
  )
  return panel('cycle-result', header, div('cycle-window', waveform(m)), tune, controls)
}

export function tableEditor(m) {
  select(m, current(m))
  const edit = panel('cycle-edit', tools(m), div('cycle-window', pencil(m)))
  const page = div(
    'cycle-editor',
    panel('cycle-top', filmstrip(m)),
    div('cycle-work', edit, playback(m))
  )
  page.dataset.module = m.id
  return page
}
