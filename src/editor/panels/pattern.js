import { limits } from '../../knf/patch/catalog.js'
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
import { symbol } from '../fabric/symbols.js'
import { midi } from '../fabric/parameter.js'
import { addEvent } from '../model/compose.js'
import { accents } from '../model/meter.js'
import { copy } from '../model/patch.js'
import { canHold, pitchLane, strikeKey } from '../model/pattern_lane.js'
import { get, editor } from '../workspace/context.js'
import { pair } from '../workspace/controls.js'
import { live, refresh } from '../workspace/live.js'
import { navigateSteps, overview, ruler } from './steps.js'
import { meterButton } from './meter.js'
import { selectPad } from '../workspace/navigation.js'
import { rememberScroll } from '../workspace/scroll.js'
import { say } from '../workspace/messages.js'
import { browse } from '../library/browser.js'
import { auditionStrike, padTarget, poke, strike, strokeTabs, tempoControl } from './play.js'
import { performanceLane } from './performance_lane.js'

function sequenceHeader(timeline) {
  const { session: s } = editor,
    seq = s.p.seq
  return head(
    'pattern-head',
    tempoControl(true),
    pair(seq, 'swing', 'Swing'),
    meterButton(s),
    overview(timeline, seq.steps),
    short('Try sounds with this pattern', span('', 'Try', span('try-more', ' sounds'), '…'), () =>
      browse('try')
    ),
    short('Clear pattern', 'Clear', () =>
      s.arrange('Clear performance', ({ seq }) => (seq.events = []))
    )
  )
}

function add(step, { pad, key, alt = false, from } = {}) {
  const { session: s, view: v } = editor
  const trigger = key ?? pad?.key ?? v.note
  const found = s.p.seq.events.find(
    (e) => e.step === step && (pad ? e.pad === pad.id : e.key === trigger)
  )
  if (found) {
    pick(found)
    return
  }
  if (s.p.seq.events.length >= limits.events) return say('Pattern full')
  if (pad && s.pad !== pad.id) selectPad(pad.id)
  s.arrange(from ? 'Paste step' : 'Add strike', (p) => {
    const e = addEvent(p, step, {
      key: trigger,
      v: from?.v ?? (alt ? 61 : 101),
      pad: pad?.id || '',
      alt: pad ? (from?.alt ?? alt) : false
    })
    if (from) {
      e.hold = from.hold
      if (!pad && !from.pad) e.tie = from.tie
      e.offset = from.offset
      if (pad && from.pad) e.pitch = from.pitch
      for (const [id, value] of Object.entries(from.holds))
        if (canHold(get(id))) e.holds[id] = value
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

function cells(seq, marks, key, pad) {
  const steps = div('steps')
  const events = new Map()
  for (const e of seq.events) if (pad ? e.pad === pad.id : e.key === key) events.set(e.step, e)
  const name = pad?.name ?? midi(key)
  for (let i = 0; i < seq.steps; i++) {
    const ev = events.get(i)
    const stroke = ev && pad ? ' · ' + (ev.alt ? pad.alt : pad.main) + ' ' + ev.v : ''
    const b = short(
      name + ' · ' + (i + 1) + stroke,
      '',
      (e) => {
        if (!ev) add(i, { pad, key, alt: e.shiftKey })
        else if (pad && e.shiftKey) changeHit('Alternate stroke', ev, (hit) => (hit.alt = !hit.alt))
        else if (e.shiftKey || editor.view.event === ev.id) remove(ev)
        else pick(ev)
      },
      'cell ' + marks[i]
    )
    b.dataset.step = i
    if (pad) b.dataset.slot = pad.id
    else b.dataset.pitch = key
    if (ev) styleHit(b, ev)
    else if (pad) b.title = 'Add ' + pad.main + ' · Shift for ' + pad.alt
    else b.removeAttribute('title')
    steps.append(pressed(b, !!ev))
  }
  return steps
}

function drums(seq, table, marks) {
  const s = editor.session
  for (const pad of s.p.pads) {
    const hear = (e) => strike(pad, e.shiftKey)
    const name = short('Play ' + pad.main + ' · Shift for ' + pad.alt, pad.name, hear, 'lane-name')
    const label = pressed(padTarget(name, pad), s.pad === pad.id)
    table.append(row('beat-lane', label, cells(seq, marks, pad.key, pad)))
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

function notes(seq, table, marks) {
  const pitches = new Set([editor.view.note, ...seq.events.map((e) => e.key)])
  for (const key of [...pitches].sort((a, b) => b - a)) {
    const name = short('Play ' + midi(key), midi(key), () => poke(key), 'lane-name')
    table.append(row('beat-lane', name, cells(seq, marks, key)))
  }
}

function inspect(e, control) {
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
  const tied = () => e.tie && e.hold >= seq.steps
  const tie =
    !pad &&
    seq.steps <= 32 &&
    short('Tie this note across loops', 'Tie', () => {
      const join = !tied()
      changeHit('Tie across loops', e, (hit) => {
        hit.tie = Number(join)
        if (join) hit.hold = Math.max(hit.hold, seq.steps)
      })
    })
  if (tie) live(tie, (n) => pressed(n, !!tied()))
  const move = live(span('step-number'), (n) => (n.textContent = e.step + 1))
  group.append(
    row(
      'event-title',
      icon('Move earlier', 'prev', () => step(-1)),
      move,
      icon('Move later', 'next', () => step(1)),
      gap(),
      short(
        'Audition strike',
        pad ? [symbol('right'), span('short-name', pad.name)] : midi(e.key),
        () => auditionStrike(e)
      ),
      gap(),
      tie,
      icon(deleteName(e), 'trash', () => remove(e))
    )
  )
  const note = pad
    ? strokeTabs(pad, e.alt ? 'B' : 'A', (stroke) =>
        changeHit('Articulation', e, (hit) => (hit.alt = stroke === 'B'))
      )
    : pair(e, 'key', 'MIDI', true)
  if (pad) note.setAttribute('aria-label', pad.name + ' · Stroke on step ' + (e.step + 1))
  group.append(row('setting-line', note, pair(e, 'hold')))
  group.append(row('setting-line', pair(e, 'v', 'Vel'), pair(e, 'offset', 'Shift')))
  if (control) group.append(control)
  else if (!s.kit)
    group.append(
      short('Use the last played pitch', '+ ' + midi(v.note), () => add((e.step + 1) % seq.steps))
    )
  return group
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
  const marks = accents(seq)
  if (s.kit) drums(seq, table, marks)
  else notes(seq, table, marks)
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
        cmd('Pitch · ' + midi(strikeKey(pad, hit)), () => {
          v.lockMod = pitchLane.id
          pick(hit)
        }),
        cmd('Edit ' + (hit.alt ? pad.alt : pad.main) + ' sound', () => {
          v.event = hit.id
          if (editor.dockMode !== 'split') editor.folded = true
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
  const lane = performanceLane(seq, e, showPattern)
  const timeline = div('sequence', ruler(marks), table, lane.panel)
  const group = div('pattern-body', timeline, inspect(e, lane.control))
  group.style.setProperty('--steps', seq.steps)
  area.replaceChildren(panel('pattern inset', sequenceHeader(timeline), group))
  if (!editor.folded) {
    rememberScroll(timeline, v, 'patternScroll')
    navigateSteps(table, focus, previous, (id) => remove(get(id)))
    if (move) $('.event-title [aria-label="' + move + '"]', group)?.focus({ preventScroll: true })
  }
  refresh()
}

export { showPattern }
