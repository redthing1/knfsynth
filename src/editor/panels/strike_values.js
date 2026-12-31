import { math } from '../../host/wasm/module.js'
import { defs } from '../../knf/patch/catalog.js'
import { number } from '../fabric/controls.js'
import { cmd, mark, pressed, row, short, span } from '../fabric/elements.js'
import { Parameter, fmt, midi } from '../fabric/parameter.js'
import { curve } from '../fabric/plot.js'
import { pitchLane, strikeKey, velocityLane } from '../model/pattern_lane.js'
import { editor, tempo } from '../workspace/context.js'
import { number as setting } from '../workspace/controls.js'
import { live, refresh } from '../workspace/live.js'
import { auditionStrike } from './play.js'

const line = (y) => 'M0 ' + 100 * y + 'H360'

function velocity() {
  return {
    range: () => [0, defs.event.v.max],
    value: (e) => e.v,
    free: () => 0,
    label: (e) => String(e.v),
    set: (e, value) => editor.session.update(e, 'v', value)
  }
}

const interval = (v) => (v > 0 ? '+' : '') + fmt(v, 0) + ' st'
const pitchName = (pad, e) => midi(strikeKey(pad, e))

function resetPitch(e) {
  editor.session.param(e, 'pitch').reset()
  if (!editor.playing) auditionStrike(e)
}

function pitchControl(pad, e) {
  const name = live(span('step-pitch'), (n) => (n.textContent = pitchName(pad, e)))
  const root = short('Reset to pad root', 'Root', () => resetPitch(e))
  return row(
    'hold-line pitch-line',
    name,
    setting(e, 'pitch', { arrows: true, format: interval }),
    live(root, (b) => (b.disabled = !e.pitch))
  )
}

function pitch(pad) {
  return {
    range: (events) => {
      const width = Math.max(...events.map((e) => Math.abs(e.pitch)))
      const extent = width <= 6 ? 6 : width <= 12 ? 12 : defs.event.pitch.max
      return [-extent, extent]
    },
    value: (e) => e.pitch,
    free: () => 0,
    guide: (y) => line(y(0)),
    label: (e) => pitchName(pad, e) + ' · ' + interval(e.pitch),
    mark: (e) => pitchName(pad, e),
    set: (e, value) => editor.session.update(e, 'pitch', value),
    // A semitone has the same drag distance at every zoom and on touch.
    drag: (start, pixels) => start - Math.round(pixels / 5),
    release: (e) => {
      if (!editor.playing) auditionStrike(e)
    },
    control: (e) => pitchControl(pad, e),
    command: (e) => cmd('Reset to ' + midi(pad.note), () => resetPitch(e))
  }
}

function unheld(m, e) {
  if (m.kind === 'macro') return m.value * 0.01
  const patch = editor.session.p
  const bpm = tempo()
  return math.lfo(m, math.clockTime(patch.seq, e, bpm) / math.duration(patch, m, bpm))
}
const sampled = (m, e) => e.holds[m.id] ?? unheld(m, e)
export const holdLabel = (m, value) =>
  m.kind === 'macro' ? fmt(value * 100, 1) + ' %' : fmt(value, 3)

function toggleHold(m, e) {
  const value = unheld(m, e)
  editor.session.arrange('Hold ' + m.name, ({ seq }) => {
    const { holds } = seq.events.find((n) => n.id === e.id)
    if (m.id in holds) delete holds[m.id]
    else holds[m.id] = value
  })
}

function write(m, e, value) {
  e.holds[m.id] = value
  editor.audio.value(e, 'holds', e.holds)
  refresh()
}

export function holdParameter(m, index, free, value, apply) {
  const s = editor.session
  const scale = m.kind === 'macro' ? 100 : 1
  const field = new Parameter({
    name: m.name + ' · Step ' + (index + 1),
    min: m.kind === 'macro' ? 0 : -1,
    max: scale,
    initial: scale * (value ?? free),
    home: scale * free,
    digits: m.kind === 'macro' ? 2 : 3,
    unit: m.kind === 'macro' ? '%' : '',
    change: () => s.finish(),
    settle: () => s.finish(true)
  })
  field.onValue((p, external) => {
    if (!external) apply?.(p.value / scale)
  })
  return field
}

function holdControl(m, e) {
  const scale = m.kind === 'macro' ? 100 : 1
  const field = holdParameter(m, e.step, unheld(m, e), e.holds[m.id], (value) => {
    editor.session.touch('Set ' + m.name, e)
    write(m, e, value)
  })
  const value = live(number(field), () => {
    if (!field.editing) field.set(scale * sampled(m, e), true)
  })
  const hold = short('Hold ' + m.name, 'Hold', () => toggleHold(m, e))
  hold.dataset.lock = m.id
  live(hold, (n) => {
    const active = m.id in e.holds
    n.textContent = active ? 'Held' : 'Hold'
    pressed(n, active)
    mark(n, (active ? 'Follow ' : 'Hold ') + m.name + ' on step ' + (e.step + 1))
  })
  return row('hold-line', span('lock-name', m.name), value, hold)
}

function movement(m, seq) {
  const macro = m.kind === 'macro'
  return {
    range: () => [macro ? 0 : -1, 1],
    value: (e) => sampled(m, e),
    free: (e) => unheld(m, e),
    guide(y) {
      if (macro) return line(y(m.value * 0.01))
      const bpm = tempo()
      const cycles = (seq.steps * math.stepTime(bpm)) / math.duration(editor.session.p, m, bpm)
      return curve(Math.max(240, Math.ceil(16 * cycles)), (t) =>
        y(math.lfo(m, (t - 0.5 / seq.steps) * cycles))
      )
    },
    label: (e) => holdLabel(m, sampled(m, e)),
    held: (e) => m.id in e.holds,
    set: (e, value) => write(m, e, value),
    control: (e) => holdControl(m, e),
    command: (e) => cmd((m.id in e.holds ? 'Free ' : 'Hold ') + m.name, () => toggleHold(m, e))
  }
}

export function strikeValues(source, pad, seq) {
  if (source === velocityLane) return velocity()
  if (source === pitchLane) return pitch(pad)
  return movement(source, seq)
}
