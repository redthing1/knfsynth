import { math } from '../../host/wasm/module.js'
import { menu, number } from '../fabric/controls.js'
import { cmd, mark, pressed, row, short, span } from '../fabric/elements.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { Parameter, fmt, midi } from '../fabric/parameter.js'
import { canvas, curve } from '../fabric/plot.js'
import { symbol } from '../fabric/symbols.js'
import { clamp } from '../model/patch.js'
import { atStrike, noteLane } from '../model/pattern_lane.js'
import { editor, get, tempo, tint } from '../workspace/context.js'
import { drag } from '../workspace/controls.js'
import { live, motion, refresh, timed } from '../workspace/live.js'
import { read } from '../workspace/readout.js'

function laneSource() {
  const { session: s, view: v } = editor
  if (v.lockMod === 'velocity') return null
  const picked = get(v.lockMod)
  if (atStrike(picked)) return picked
  return s.p.mods.find((m) => m.kind === 'lfo' && atStrike(m))
}

function chooseSource(m, redraw) {
  const items = [{ id: 'velocity', name: 'Velocity' }, ...editor.session.p.mods.filter(atStrike)]
  const picker = menu(
    'Edit performance lane',
    items.map((o) => ({
      name: o.name,
      current: o.id === (m?.id ?? 'velocity'),
      hint: o.kind === 'macro' ? 'Macro' : o.kind === 'lfo' ? 'LFO' : '',
      action: () => {
        editor.view.lockMod = o.id
        redraw()
      }
    })),
    span('lane-title', m?.name ?? 'Velocity'),
    'key lane-picker'
  )
  picker.append(symbol('down'))
  return picker
}

function chooseNotes(seq, selected, redraw) {
  const v = editor.view
  const key = selected?.key ?? v.note
  const choices = [
    ['all', 'All notes'],
    ['pitch', midi(key) + ' only'],
    ['high', 'Highest'],
    ['low', 'Lowest']
  ]
  const current = choices.find(([id]) => id === v.noteLane) || choices[0]
  const menuItems = choices.map(([mode, name]) => ({
    name,
    current: current[0] === mode,
    action: () => {
      v.noteLane = mode
      const next = noteLane(seq.events, mode, key).find((e) => e.step === selected?.step)
      if (next) v.event = next.id
      redraw()
    }
  }))
  const picker = menu('Notes in the lane', menuItems, current[1], 'flat lane-scope')
  picker.append(symbol('down'))
  return picker
}

function unheld(m, e) {
  if (m.kind === 'macro') return m.value * 0.01
  const patch = editor.session.p
  const bpm = tempo()
  return math.lfo(m, math.clockTime(patch.seq, e, bpm) / math.duration(patch, m, bpm))
}
const sampled = (m, e) => e.holds[m.id] ?? unheld(m, e)
const label = (m, value) => (m.kind === 'macro' ? fmt(value * 100, 1) + ' %' : fmt(value, 3))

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

function holdControl(m, e) {
  const s = editor.session
  const scale = m.kind === 'macro' ? 100 : 1
  const field = new Parameter({
    name: m.name + ' · Step ' + (e.step + 1),
    min: m.kind === 'macro' ? 0 : -1,
    max: scale,
    initial: scale * sampled(m, e),
    home: scale * unheld(m, e),
    digits: m.kind === 'macro' ? 2 : 3,
    unit: m.kind === 'macro' ? '%' : '',
    change: () => s.finish(),
    settle: () => s.finish(true)
  })
  field.onValue((p, external) => {
    if (external) return
    s.touch('Set ' + m.name, e)
    write(m, e, p.value / scale)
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

function gateBar(g, steps, x) {
  const line = g.trace('gate-length')
  const end = g.handle('Gate', 'gate-end')
  end.element.title = 'Drag for note length'
  return (hit) => {
    if (!hit) {
      line('')
      end(-1, 0)
      return
    }
    // a key can stay down across the end of the pattern.
    const left = x(hit) % 1
    const right = left + hit.hold / steps
    const wrap = right > 1 ? 'M0 92H' + Math.min(1, right - 1) * 360 : ''
    line('M' + left * 360 + ' 92H' + Math.min(1, right) * 360 + wrap)
    end(right > 1 ? right % 1 : right, 0.92)
  }
}

// the stem joins the played value to the value the free control would have supplied.
function performanceLane(seq, selected, redraw) {
  const { session: s, view: v } = editor
  const m = laneSource(),
    steps = seq.steps
  const key = selected?.key ?? v.note
  let events = s.kit
    ? seq.events.filter((e) => e.pad === s.pad)
    : noteLane(seq.events, v.noteLane, key)
  // a deliberate selection outside a filtered chord should still be editable.
  if (!s.kit && selected && !events.includes(selected)) {
    v.noteLane = 'all'
    events = seq.events
  }
  const side = row('lane-side', chooseSource(m, redraw))
  if (!s.kit) side.append(chooseNotes(seq, selected, redraw))

  const g = canvas(
    m ? 'Drag to set ' + m.name + ' per hit' : 'Drag to set velocity',
    'performance-lane'
  )
  if (m) tint(g, m)
  const low = m?.kind === 'lfo' ? -1 : 0
  // leave the baseline clear for the selected gate and its handle.
  const baseline = 0.77,
    range = 0.66
  const y = (value) => baseline - (range * (value - low)) / (1 - low)
  const level = (pos) => clamp(low + ((baseline - pos) * (1 - low)) / range, low, 1)
  const x = (e) => (math.clockTime(seq, e) / math.stepTime(seq.bpm) + 0.5) / steps
  const at = (e) => y(m ? sampled(m, e) : e.v / 127)
  const line = g.trace('performance-curve')
  const gate = gateBar(g, steps, x)
  const marks = events.map((e) => [e, g.trace('stem'), g.handle(e.id, 'strike-value')])
  const cursor = g.handle('Playhead', 'locator')
  cursor(-1, 0)
  motion(g, (i) => cursor(i.playing ? (i.seq / math.stepTime(tempo()) + 0.5) / steps : -1, 0))
  timed(g, () => {
    gate(get(v.event))
    if (m?.kind === 'macro') line('M0 ' + 100 * y(m.value * 0.01) + 'H360')
    if (m?.kind === 'lfo') {
      const bpm = tempo()
      const cycles = (steps * math.stepTime(bpm)) / math.duration(s.p, m, bpm)
      line(
        curve(Math.max(240, Math.ceil(16 * cycles)), (t) =>
          y(math.lfo(m, (t - 0.5 / steps) * cycles))
        )
      )
    }
    for (const [e, stem, place] of marks) {
      const el = place.element
      el.classList.toggle('picked', e.id === v.event)
      el.classList.toggle('frozen', !!m && m.id in e.holds)
      const name = e.pad ? get(e.pad).name : midi(e.key)
      el.title = name + ' · ' + (e.step + 1) + ' · ' + (m ? label(m, sampled(m, e)) : e.v)
      const start = m ? y(unheld(m, e)) : baseline
      const px = x(e)
      stem('M' + px * 360 + ' ' + 100 * start + 'V' + 100 * at(e))
      place(px, at(e))
    }
  })

  if (m)
    onContext(g, (target, point) => {
      const e = get(target.dataset.name)
      if (e?.kind !== 'event') return
      const toggle = cmd((m.id in e.holds ? 'Free ' : 'Hold ') + m.name, () => toggleHold(m, e))
      return openCommands(target, 'Step ' + (e.step + 1), [toggle], point)
    })

  drag(
    g,
    'Edit strike',
    (q) => {
      if (q.ev.target.classList.contains('gate-end')) {
        const owner = get(v.event)
        return { owner, gate: owner.hold }
      }
      // several pitches can share a step. prefer the selected note on an exact tie.
      let owner,
        distance = Infinity
      for (const e of events) {
        const dx = Math.abs(q.x - x(e)) * q.w
        if (dx > Math.max(12, (q.w / steps) * 0.55)) continue
        const d = dx + Math.abs(q.y - at(e)) * q.h * 0.24
        if (d < distance || (d === distance && e.id === v.event)) {
          owner = e
          distance = d
        }
      }
      if (!owner) return false
      v.event = owner.id
      const relative = q.ev.shiftKey || q.ev.pointerType === 'touch'
      return { owner, start: relative ? at(owner) : q.y }
    },
    (q, { owner: e, start, gate }) => {
      if (gate != null) {
        const { dx } = q.travel('x')
        const length = gate + dx * steps
        s.update(e, 'hold', dx ? Math.round(length * 100) / 100 : gate)
        return
      }
      const { dy, stepY } = q.travel('y')
      if (!stepY || (Math.abs(q.dy * q.h) < 1 && dy !== 0)) return
      const value = level(start + dy)
      if (m) {
        write(m, e, value)
        read(m.name + ' · Step ' + (e.step + 1), label(m, value))
      } else s.update(e, 'v', value * 127)
    },
    () => redraw()
  )
  return row('lane-controls', side, g)
}

export { laneSource, holdControl, performanceLane }
