import { limits, readsHits, stepCells } from '../../knf/patch/catalog.js'
import { compareChoice } from '../fabric/choice_hold.js'
import { cmd, row, div, short, span } from '../fabric/elements.js'
import { valueMenu } from '../fabric/input.js'
import { onContext } from '../fabric/menu.js'
import { pulseCount, stepHits } from '../model/step_hits.js'
import { columnAt } from '../model/stroke.js'
import { pickHits } from '../modules/hit_picker.js'
import { handStrikes } from '../modules/hit_rows.js'
import { get, param, part, signal, val } from '../workspace/context.js'
import { drag } from '../workspace/controls.js'
import { activePlot, live, triggerAge } from '../workspace/live.js'
import { inspectCandidates } from '../workspace/model_comparison.js'
import { read } from '../workspace/readout.js'

function playRow(lane, m, fields, hits, snap, hold) {
  const shift = param(m, 'shift')
  const stepAt = (x) => {
    const row = hits()
    return row[columnAt(x, row.length)]?.step
  }
  onContext(lane, (_, point) => {
    const bounds = lane.getBoundingClientRect()
    const step = stepAt(((point?.x ?? bounds.x) - bounds.x) / bounds.width)
    if (step == null) return pickHits(lane, m)
    return valueMenu(fields[step], [cmd('Pick hits…', () => pickHits(lane, m))], point)
  })

  drag(
    lane,
    'Move ' + m.name,
    (q) => {
      const row = hits()
      const column = columnAt(q.x, row.length)
      const step = row[column]?.step
      if (step == null) return false
      const field = fields[step].parameter
      hold(step)
      return { row, column, step, field, initial: field.value, shift: shift.value }
    },
    (q, state) => {
      const { row, column, step, field, initial } = state
      const horizontal = q.dx * q.w
      const vertical = -q.dy * q.h
      if (!state.axis) {
        if (Math.max(Math.abs(horizontal), Math.abs(vertical)) < 4) return
        state.axis = Math.abs(horizontal) > Math.abs(vertical) ? 'shift' : 'level'
      }
      if (state.axis === 'shift') {
        const index = columnAt(q.x, row.length)
        if (row[index].position == null) return
        const distance = row[index].position - row[column].position
        shift.set(state.shift + distance)
        read(m.name + ' · Shift', shift.format())
      } else {
        const fine = q.ev.shiftKey
        const amount = ((field.max - field.min) * vertical) / (fine ? 840 : 84)
        field.set(snap(field.clamp(initial + amount), fine))
        read(m.name + ' · Step ' + (step + 1), field.format())
      }
      hold(step)
    },
    () => hold()
  )
}

// The same value can be heard more than once in the visible turn.
// Keep the editable bars in place while following pulses underneath.
export function incomingHits(m, fields, cells, hear, snap) {
  const hand = get(m.triggerFrom)
  if (hand?.kind !== 'dust' && hand?.kind !== 'contact') return
  const owner = part(hand.id)
  const lane = div('step-hits')
  const label = span('pair-name')
  const strip = row('step-turn', label, lane)
  let hits = [],
    contacts,
    over,
    held,
    bar,
    prior,
    frame

  function light() {
    const step = held ?? hits[over]?.step ?? bar
    for (const [i, cell] of cells.entries()) cell.classList.toggle('pointed', step === i)
    for (const [i, hit] of hits.entries())
      chips[i].classList.toggle('pointed', step != null && hit.step === step)
  }

  strip.point = (step) => {
    if (step === bar) return
    bar = step
    light()
  }
  const positions = Array.from({ length: limits.contacts }, (_, i) => i)
  const inspect = inspectCandidates(
    positions,
    (i) => hear(stepCells[hits[i].step]),
    (i) => {
      over = i
      light()
    },
    { bind: compareChoice }
  )
  const chips = positions.map((i) => {
    const chip = span('step-hit')
    chip.gap = short('Hold · Pick hits', '–', () => pickHits(chip, m), 'flat')
    inspect(chip, i)
    lane.append(chip)
    return chip
  })
  playRow(
    lane,
    m,
    fields,
    () => hits,
    snap,
    (step) => {
      held = step
      if (held == null) draw(frame)
      light()
    }
  )

  function mapping(start, rule, active, sounding) {
    const next = { ...rule, start, contacts, active, sounding }
    if (prior && Object.keys(next).every((key) => prior[key] === next[key])) return
    prior = next
    hits = stepHits(rule, contacts, start)
    if (contacts && val(hand, 'clock')) label.textContent = 'One pass'
    else
      label.textContent = 'Hits ' + (start + 1) + '–' + (start + (contacts?.length || hits.length))

    // Pressure can move the next hit before this one has let go.
    // The player owns the step that is sounding now.
    for (const [i, hit] of hits.entries()) {
      const now = hit.number <= active + 1 && active < hit.end
      chips[i].classList.toggle('now', now)
      if (now && hit.step != null && sounding < rule.slots) hit.step = sounding
    }
    light()
    for (const [i, chip] of chips.entries()) {
      chip.hidden = i >= hits.length
      if (chip.hidden) continue
      const { number, step } = hits[i]
      chip.disabled = step == null
      if (chip.disabled) {
        if (!chip.gap.isConnected) chip.replaceChildren(chip.gap)
      } else if (chip.textContent !== String(step + 1)) chip.textContent = step + 1
      chip.classList.toggle('skip', chip.disabled)
      chip.title =
        'Hit ' +
        number +
        (chip.disabled
          ? ' · Hold'
          : ' · Step ' + (step + 1) + ' · Value ↕ · Shift ↔ · M to compare')
      chip.style.setProperty('--level', (step == null ? 0 : m[stepCells[step]]) + '%')
    }
  }

  function draw(info) {
    frame = info
    if (strip.hidden) return
    const liveValue = (key) => Math.round(signal(m, key, info?.controls))
    const rule = {
      first: liveValue('first'),
      every: liveValue('every'),
      hitMask: m.hitMask,
      slots: m.slots,
      shift: liveValue('shift'),
      order: m.order
    }
    let active = -1
    if (contacts) {
      const age = triggerAge(info, owner) - val(owner.amp, 'wait')
      if (!val(hand, 'clock')) active = contacts.findLastIndex((row) => row.at <= age)
    } else active = Math.floor(info?.cursor?.[hand.id] ?? -1)
    const width = pulseCount(rule)
    const turn = Math.floor(Math.max(0, active) / width)
    const start = contacts ? 0 : turn * width
    // Keep the same turn under the hand through a long drag.
    if (held != null) mapping(hits[0].number - 1, rule, -1)
    else mapping(start, rule, active, info?.steps?.[m.id])
  }

  live(strip, () => {
    strip.hidden = !readsHits(m)
    if (strip.hidden) return
    if (hand.kind === 'contact') contacts = handStrikes(hand, limits.contacts, m)
    strip.hidden = contacts?.length === 0
    prior = null
    draw(frame)
  })
  activePlot(lane, hand, draw)
  return strip
}
