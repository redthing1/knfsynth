import { math } from '../../host/wasm/module.js'
import { menu } from '../fabric/controls.js'
import { row, span } from '../fabric/elements.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { midi } from '../fabric/parameter.js'
import { canvas } from '../fabric/plot.js'
import { symbol } from '../fabric/symbols.js'
import { clamp } from '../model/patch.js'
import { defaultLane, noteLane, performanceLanes, pitchLane } from '../model/pattern_lane.js'
import { editor, get, tempo, tint } from '../workspace/context.js'
import { drag } from '../workspace/controls.js'
import { live, motion, refresh, timed } from '../workspace/live.js'
import { read } from '../workspace/readout.js'
import { strikeValues } from './strike_values.js'

function chooseSource(m, items, redraw) {
  const picker = menu(
    'Edit performance lane',
    items.map((o) => ({
      name: o.name,
      current: o === m,
      hint: o.kind === 'macro' ? 'Macro' : o.kind === 'lfo' ? 'LFO' : '',
      action: () => {
        editor.view.lockMod = o.id
        redraw()
      }
    })),
    span('lane-title', m.name),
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

// The bottom of the plot stays clear for the selected gate and its handle.
function axis([low, high]) {
  const baseline = 0.77
  const scale = 0.66 / (high - low)
  return {
    y: (value) => baseline - (clamp(value, low, high) - low) * scale,
    level: (y) => clamp(low + (baseline - y) / scale, low, high)
  }
}

// Several pitches can share a step. Prefer the selected note on an exact tie.
function nearest(q, events, x, y, steps) {
  let owner
  let distance = Infinity
  for (const e of events) {
    const dx = Math.abs(q.x - x(e)) * q.w
    if (dx > Math.max(12, (q.w / steps) * 0.55)) continue
    const d = dx + Math.abs(q.y - y(e)) * q.h * 0.24
    if (d < distance || (d === distance && e.id === editor.view.event)) {
      owner = e
      distance = d
    }
  }
  return owner
}

function performanceLane(seq, selected, redraw) {
  const { session: s, view: v } = editor
  const lanes = performanceLanes(s.p)
  const m = lanes.find((m) => m.id === v.lockMod) ?? defaultLane(s.p, s.pad, lanes)
  const pad = get(s.pad)
  const lane = strikeValues(m, pad, seq)
  const pitch = m === pitchLane
  const { steps } = seq
  const key = selected?.key ?? v.note
  let events = s.kit
    ? seq.events.filter((e) => e.pad === s.pad)
    : noteLane(seq.events, v.noteLane, key)
  // a deliberate selection outside a filtered chord should still be editable.
  if (!s.kit && selected && !events.includes(selected)) {
    v.noteLane = 'all'
    events = seq.events
  }
  const side = row('lane-side', chooseSource(m, lanes, redraw))
  if (!s.kit) side.append(chooseNotes(seq, selected, redraw))
  if (pitch)
    side.append(live(span('lane-root'), (n) => (n.textContent = 'Root ' + midi(pad.note))))

  const g = canvas('Drag to set ' + m.name + ' per hit', 'performance-lane')
  if (m.kind) tint(g, m)
  g.classList.toggle('pitch-lane', pitch)
  let scale = axis(lane.range(events))
  const x = (e) => (math.clockTime(seq, e) / math.stepTime(seq.bpm) + 0.5) / steps
  const at = (e) => scale.y(lane.value(e))
  const guide = g.trace('performance-curve')
  const gate = gateBar(g, steps, x)
  const marks = events.map((e) => [e, g.trace('stem'), g.handle(e.id, 'strike-value')])
  const cursor = g.handle('Playhead', 'locator')
  cursor(-1, 0)
  motion(g, (i) => cursor(i.playing ? (i.seq / math.stepTime(tempo()) + 0.5) / steps : -1, 0))
  timed(g, () => {
    // Refitting mid-gesture would move every other hit under the pointer.
    if (!g.hasAttribute('data-active')) scale = axis(lane.range(events))
    gate(get(v.event))
    if (lane.guide) guide(lane.guide(scale.y))
    for (const [e, stem, place] of marks) {
      const el = place.element
      el.classList.toggle('picked', e.id === v.event)
      el.classList.toggle('frozen', !!lane.held?.(e))
      const name = pad?.name ?? midi(e.key)
      el.title = name + ' · ' + (e.step + 1) + ' · ' + lane.label(e)
      const px = x(e)
      const py = at(e)
      if (lane.mark) {
        el.dataset.note = lane.mark(e)
        el.classList.toggle('above', py > 0.38)
        el.style.setProperty('--note-align', px < 0.08 ? '0%' : px > 0.92 ? '-100%' : '-50%')
      }
      stem('M' + px * 360 + ' ' + 100 * scale.y(lane.free(e)) + 'V' + 100 * py)
      place(px, py)
    }
  })

  if (lane.command)
    onContext(g, (target, point) => {
      const e = get(target.dataset.name)
      if (e?.kind !== 'event') return
      return openCommands(target, 'Step ' + (e.step + 1), [lane.command(e)], point)
    })

  drag(
    g,
    'Edit strike',
    (q) => {
      if (q.ev.target.classList.contains('gate-end')) {
        const owner = get(v.event)
        return { owner, gate: owner.hold }
      }
      const owner = nearest(q, events, x, at, steps)
      if (!owner) return false
      v.event = owner.id
      refresh()
      const relative = q.ev.shiftKey || q.ev.pointerType === 'touch'
      const start = relative ? at(owner) : q.y
      return { owner, start: lane.drag ? lane.value(owner) : start }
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
      lane.set(e, lane.drag ? lane.drag(start, dy * q.h) : scale.level(start + dy))
      if (lane.control) read(m.name + ' · Step ' + (e.step + 1), lane.label(e))
    },
    (cancel, { owner, gate }) => {
      if (!cancel && gate == null) lane.release?.(owner)
      redraw()
    }
  )
  return {
    panel: row('lane-controls', side, g),
    control: selected && lane.control?.(selected)
  }
}

export { performanceLane }
