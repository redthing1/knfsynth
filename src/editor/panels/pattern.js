import { math } from '../../host/wasm/module.js'
import { limits, patternLengths } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import {
  span,
  div,
  row,
  panel,
  head,
  gap,
  pressed,
  $,
  cmd,
  short,
  icon
} from '../fabric/elements.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { midi, fmt } from '../fabric/parameter.js'
import { canvas, curve } from '../fabric/plot.js'
import { symbol } from '../fabric/symbols.js'
import { addEvent, doublePattern } from '../model/compose.js'
import { clamp, copy } from '../model/patch.js'
import { atStrike } from '../model/pattern_fit.js'
import { get, tint, editor, tempo } from '../workspace/context.js'
import { pair, drag } from '../workspace/controls.js'
import { live, motion, refresh, timed } from '../workspace/live.js'
import { navigateSteps, overview, ruler } from './steps.js'
import { selectPad } from '../workspace/navigation.js'
import { read } from '../workspace/readout.js'
import { say } from '../workspace/messages.js'
import { browse } from '../library/browser.js'
import { padTarget, poke, strike, strokeTabs, tempoControl } from './play.js'

const movements = () => atStrike(editor.session.p)
const free = (m, e) => {
  const p = editor.session.p
  const bpm = tempo()
  return math.lfo(m, math.clockTime(p.seq, e, bpm) / math.duration(p, m, bpm))
}
const sampled = (m, e) => e.holds[m.id] ?? free(m, e)
function laneSource() {
  const a = movements()
  if (editor.view.lockMod === 'velocity') return null
  return a.find((m) => m.id === editor.view.lockMod) || a[0]
}

function chooseSource(m) {
  const items = [{ id: 'velocity', name: 'Velocity' }, ...movements()]
  const b = menu(
    'Edit performance lane',
    items.map((o) =>
      cmd(o.name, () => {
        editor.view.lockMod = o.id
        showPattern()
      })
    ),
    m?.name || 'Velocity',
    'key lane-picker'
  )
  b.append(symbol('down'))
  return b
}

function sequenceHeader(timeline) {
  const { session: s } = editor,
    seq = s.p.seq
  const lengths = patternLengths.map((n) =>
    cmd(n + ' steps', () =>
      s.arrange('Pattern length', ({ seq }) => {
        seq.steps = n
        seq.events = seq.events.filter((e) => e.step < n)
      })
    )
  )
  const twice = seq.steps * 2
  if (patternLengths.includes(twice) && seq.events.length && seq.events.length * 2 <= limits.events)
    lengths.push({
      ...cmd('Duplicate to ' + twice + ' steps', () => s.arrange('Duplicate pattern', doublePattern)),
      separate: true
    })
  return head(
    'pattern-head',
    tempoControl(true),
    pair(seq, 'swing', 'Swing'),
    menu('Length of pattern', lengths, seq.steps + ' steps'),
    overview(timeline, seq.steps),
    short('Try sounds with this pattern', span('', 'Try', span('try-more', ' sounds'), '…'), () =>
      browse('try')
    ),
    short('Clear all events · undo to restore', 'Clear', () =>
      s.arrange('Clear performance', ({ seq }) => (seq.events = []))
    )
  )
}

function add(step, { pad, key, alt = false, from } = {}) {
  const { session: s, view: v } = editor
  const pitch = key ?? pad?.key ?? v.note
  const found = s.p.seq.events.find(
    (e) => e.step === step && (pad ? e.pad === pad.id : e.key === pitch)
  )
  if (found) {
    pick(found)
    return
  }
  if (s.p.seq.events.length >= limits.events) return say('Pattern full')
  if (pad && s.pad !== pad.id) selectPad(pad.id)
  s.arrange(from ? 'Paste step' : 'Add strike', (p) => {
    const e = addEvent(p, step, {
      key: pitch,
      v: from?.v ?? (alt ? 61 : 101),
      pad: pad?.id || '',
      alt: pad ? (from?.alt ?? alt) : false
    })
    if (from) {
      e.hold = from.hold
      e.offset = from.offset
      for (const [id, value] of Object.entries(from.holds))
        if (get(id)?.kind === 'lfo') e.holds[id] = value
    }
    v.event = e.id
  })
}

function changeHit(name, hit, edit) {
  editor.session.arrange(name, ({ seq }) =>
    edit(
      seq.events.find((e) => e.id === hit.id),
      seq
    )
  )
}

const deleteName = (e) => (e.pad ? 'Delete hit' : 'Delete note')

function remove(e) {
  editor.session.arrange(deleteName(e), ({ seq }) => {
    seq.events = seq.events.filter((hit) => hit.id !== e.id)
  })
}

function pick(e) {
  editor.view.event = e.id
  if (e.pad && editor.session.pad !== e.pad) selectPad(e.pad, '')
  else showPattern()
}

// one audition key, independent of held keys and released by the player's step clock.
function audition({ id: preview, key, v, pad, alt }) {
  const id = 'step-audition'
  editor.audio.off(id)
  editor.audio.hit({ id, preview, key, v, pad, alt })
}

function alternate(pad, e) {
  const s = editor.session
  return e.shiftKey || (s.pad === pad?.id && s.scope === 'B')
}

function cells(seq, key, pad) {
  const steps = div('steps')
  const events = new Map()
  for (const e of seq.events)
    if (pad ? e.pad === pad.id : e.key === key) events.set(e.step, e)
  const name = pad?.name ?? midi(key)
  for (let i = 0; i < seq.steps; i++) {
    const ev = events.get(i)
    const stroke = ev && pad ? ' · ' + (ev.alt ? pad.alt : pad.main) + ' ' + ev.v : ''
    const b = short(
      name + ' · ' + (i + 1) + stroke,
      '',
      (e) => {
        if (!ev) add(i, { pad, key, alt: alternate(pad, e) })
        else if (pad && e.shiftKey) changeHit('Alternate stroke', ev, (hit) => (hit.alt = !hit.alt))
        else if (e.shiftKey || editor.view.event === ev.id) remove(ev)
        else pick(ev)
      },
      'cell'
    )
    b.dataset.step = i
    if (pad) b.dataset.slot = pad.id
    else b.dataset.pitch = key
    if (ev) styleHit(b, ev)
    steps.append(pressed(b, !!ev))
  }
  return steps
}

function drums(seq, table) {
  const s = editor.session
  for (const pad of s.p.pads) {
    const hear = (e) => {
      if (s.pad !== pad.id) selectPad(pad.id)
      strike(pad, alternate(pad, e))
    }
    const name = short('Play ' + pad.name, pad.name, hear, 'lane-name')
    const label = pressed(padTarget(name, pad), s.pad === pad.id)
    table.append(row('beat-lane', label, cells(seq, pad.key, pad)))
  }
}

function styleHit(b, e) {
  b.dataset.event = e.id
  b.classList.toggle('alt', !!e.alt)
  b.classList.toggle('picked', editor.view.event === e.id)
  live(b, (n) => {
    n.style.setProperty('--vel', e.v / 127)
    n.classList.toggle('is-held', Object.keys(e.holds).length > 0)
  })
}

function notes(seq, table) {
  const pitches = new Set([editor.view.note, ...seq.events.map((e) => e.key)])
  for (const key of [...pitches].sort((a, b) => b - a)) {
    const name = short('Play ' + midi(key), midi(key), () => poke(key), 'lane-name')
    table.append(row('beat-lane', name, cells(seq, key)))
  }
}

function inspect(e) {
  const { session: s, view: v } = editor,
    seq = s.p.seq
  if (!e)
    return row(
      'empty-inspect',
      span(
        'quiet',
        s.kit ? 'Choose a cell to add a hit.' : 'Play a key, then add it to the pattern.'
      ),
      !s.kit && short('Add note', '+ ' + midi(v.note), () => add(0))
    )
  const group = div('note-edit')
  function step(by) {
    changeHit('Move strike', e, (hit, seq) => {
      const next = (hit.step + by + seq.steps) % seq.steps
      const other = seq.events.find(
        (o) => o.step === next && (hit.pad ? o.pad === hit.pad : o.key === hit.key)
      )
      if (other) other.step = hit.step
      hit.step = next
    })
  }
  const pad = s.p.pads.find((d) => d.id === e.pad)
  const move = live(span('step-number'), (n) => (n.textContent = e.step + 1))
  group.append(
    row(
      'event-title',
      icon('Move earlier', 'prev', () => step(-1)),
      move,
      icon('Move later', 'next', () => step(1)),
      gap(),
      short('Audition strike', pad?.name || midi(e.key), () => audition(e)),
      gap(),
      icon(deleteName(e), 'trash', () => remove(e))
    )
  )
  const note = pad
    ? strokeTabs(pad, e.alt ? 'B' : 'A', (stroke) =>
        changeHit('Articulation', e, (hit) => (hit.alt = stroke === 'B'))
      )
    : pair(e, 'key', 'MIDI', true)
  group.append(row('setting-line', note, pair(e, 'hold')))
  group.append(row('setting-line', pair(e, 'v', 'Vel'), pair(e, 'offset', 'Shift')))
  const m = laneSource()
  if (m) {
    const value = live(span('hold-value'), (n) => (n.textContent = fmt(sampled(m, e), 2)))
    const hold = short('Keep the current ' + m.name + ' value on this strike', 'Hold', () => {
      changeHit('Hold movement on one strike', e, (hit) => {
        if (hit.holds[m.id] != null) delete hit.holds[m.id]
        else hit.holds[m.id] = sampled(m, hit)
      })
    })
    live(hold, (n) => {
      n.textContent = e.holds[m.id] == null ? 'Hold' : 'Free'
      pressed(n, e.holds[m.id] != null)
      n.title =
        e.holds[m.id] == null
          ? 'Hold this strike at its current value'
          : 'Follow the movement again'
    })
    hold.dataset.lock = m.id
    group.append(row('hold-line', span('lock-name', m.name), value, hold))
  } else if (!s.kit)
    group.append(
      short('Use the last played pitch', '+ ' + midi(v.note), () => add((e.step + 1) % seq.steps))
    )
  return group
}

function gateBar(g, steps, x) {
  const line = g.trace('gate-length')
  const end = g.handle('Gate', 'gate-end')
  end.element.title = 'Drag to change the gate · Shift for fine control'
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

function lane(seq, selected) {
  const { session: s, view: v } = editor,
    m = laneSource(),
    steps = seq.steps
  const key = selected?.key ?? v.note,
    pad = selected?.pad || s.pad
  const events = seq.events.filter((e) => (s.kit ? e.pad === pad : e.key === key))
  const g = canvas(
    m
      ? 'Drag a point to hold a value on one strike. Free follows the curve again.'
      : 'Drag the height of a strike for its velocity.',
    'performance-lane'
  )
  if (m) tint(g, m)
  const x = (e) => (math.clockTime(seq, e) / math.stepTime(seq.bpm) + 0.5) / steps
  const y = (e) => (m ? 0.5 - 0.397 * sampled(m, e) : 0.9 - (0.8 * e.v) / 127)
  const line = g.trace('performance-curve')
  const gate = gateBar(g, steps, x)
  const marks = events.map((e) => [e, g.trace('stem'), g.handle(e.id, 'strike-value')])
  const cursor = g.handle('Playhead', 'locator')
  cursor(-1, 0)
  motion(g, (i) => cursor(i.playing ? (i.seq / math.stepTime(tempo()) + 0.5) / steps : -1, 0))
  timed(g, () => {
    gate(get(v.event))
    if (m) {
      const bpm = tempo()
      const cycles = (steps * math.stepTime(bpm)) / math.duration(s.p, m, bpm)
      line(
        curve(
          Math.max(240, Math.ceil(16 * cycles)),
          (t) => 0.5 - 0.397 * math.lfo(m, (t - 0.5 / steps) * cycles)
        )
      )
    }
    for (const [e, stem, place] of marks) {
      const el = g.querySelector('[data-name="' + e.id + '"]')
      el.classList.toggle('picked', e.id === v.event)
      el.classList.toggle('frozen', !!m && e.holds[m.id] != null)
      // The stem shows the difference between a held strike and the
      // moving value it would have received at that time.
      const start = m ? 0.5 - 0.397 * free(m, e) : 0.94
      const px = x(e)
      stem('M' + px * 360 + ' ' + start * 100 + 'V' + 100 * y(e))
      place(px, y(e))
    }
  })
  drag(
    g,
    'Edit strike',
    (q) => {
      if (q.ev.target.classList.contains('gate-end')) {
        const owner = get(v.event)
        return { owner, gate: owner.hold }
      }
      const hit = events.map((e) => [Math.abs(q.x - x(e)) * q.w, e]).sort((a, b) => a[0] - b[0])[0]
      if (!hit || hit[0] > Math.max(16, (q.w / steps) * 0.6)) return false
      v.event = hit[1].id
      return { owner: hit[1], start: y(hit[1]) }
    },
    (q, { owner: e, start, gate }) => {
      if (gate != null) {
        const length = gate + q.dx * steps * (q.ev.shiftKey ? 0.1 : 1)
        s.update(e, 'hold', q.dx ? Math.round(length * 100) / 100 : gate)
        return
      }
      if (Math.abs(q.dy * q.h) < 1) return
      const pos = q.ev.shiftKey ? start + q.dy * 0.15 : q.y
      if (m) {
        e.holds[m.id] = clamp((0.5 - pos) / 0.397, -1, 1)
        editor.audio.value(e, 'holds', e.holds)
        read(m.name + ' · strike ' + (e.step + 1), fmt(e.holds[m.id], 3))
      } else s.update(e, 'v', ((0.9 - pos) * 127) / 0.8)
      refresh()
    },
    () => showPattern()
  )
  return row('lane-controls', row('lane-side', chooseSource(m)), g)
}

function showPattern() {
  if (editor.view.aux !== 'Pattern') return
  const area = $('#lower')
  const previous = $('.pattern-grid .picked', area)?.dataset
  const focus = document.activeElement
  const move = focus?.closest('.event-title') && focus.getAttribute('aria-label')
  const { session: s, view: v } = editor,
    seq = s.p.seq
  const table = div('pattern-grid')
  const e = s.eventFor(v.event)
  v.event = e?.id
  if (s.kit) drums(seq, table)
  else notes(seq, table)
  onContext(table, (target, point) => {
    const cell = target.closest('.cell')
    if (!cell) return
    if (!cell.dataset.event) {
      const step = Number(cell.dataset.step)
      const pad = get(cell.dataset.slot)
      const key = pad?.key ?? Number(cell.dataset.pitch)
      const name = pad?.name ?? midi(key)
      const options = [
        cmd('Add ' + (pad?.main ?? name), () => add(step, { pad, key })),
        cmd('Add ' + (pad?.alt ?? 'soft ' + name), () => add(step, { pad, key, alt: true }))
      ]
      if (v.copiedStep)
        options.push(cmd('Paste', () => add(step, { pad, key, from: v.copiedStep })))
      return openCommands(cell, name, options, point)
    }
    const hit = get(cell.dataset.event)
    const pad = get(hit.pad)
    const options = [cmd('Edit ' + (pad ? pad.name : midi(hit.key)), () => pick(hit))]
    if (pad)
      options.push(
        cmd('Edit ' + (hit.alt ? pad.alt : pad.main) + ' sound', () => {
          v.event = hit.id
          if (editor.compactDock) editor.folded = true
          const scope = hit.alt ? 'B' : 'A'
          if (s.pad === pad.id && s.scope === scope) editor.redraw.dock()
          else selectPad(pad.id, scope)
        }),
        cmd('Use ' + (hit.alt ? pad.main : pad.alt), () =>
          changeHit('Alternate stroke', hit, (e) => (e.alt = !e.alt))
        )
      )
    options.push(
      cmd('Copy', () => {
        v.copiedStep = copy(hit)
        say('Step copied')
      }),
      cmd(deleteName(hit), () => remove(hit), 'trash')
    )
    return openCommands(cell, 'Step ' + (hit.step + 1), options, point)
  })
  const timeline = div('sequence', ruler(seq.steps), table, lane(seq, e))
  const group = div('pattern-body', timeline, inspect(e))
  group.style.setProperty('--steps', seq.steps)
  area.replaceChildren(panel('pattern inset', sequenceHeader(timeline), group))
  if (!editor.folded) {
    if (v.patternScroll) timeline.scrollTo(v.patternScroll)
    timeline.onscroll = () => {
      v.patternScroll = { left: timeline.scrollLeft, top: timeline.scrollTop }
    }
    navigateSteps(table, focus, previous, (id) => remove(get(id)))
    if (move) $('.event-title [aria-label="' + move + '"]', group)?.focus({ preventScroll: true })
  }
  refresh()
}

export { showPattern }
