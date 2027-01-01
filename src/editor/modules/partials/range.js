import { row, short, span } from '../../fabric/elements.js'
import { fmt } from '../../fabric/parameter.js'
import { bank } from '../../model/bank.js'
import { clamp } from '../../model/patch.js'
import { editor } from '../../workspace/context.js'
import { live } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { fieldIndex } from '../field.js'
import { choose, state, values, data } from './state.js'

export function range({ i, anchor }) {
  const first = Math.min(i, anchor)
  const last = Math.max(i, anchor)
  return { first, last, name: first + 1 + '–' + (last + 1) }
}

const steps = {
  Level: { step: 3, travel: 72 },
  Phase: { step: 45, travel: 360 },
  Tune: { step: 10, travel: 200 },
  Ring: { step: 1, travel: Math.log2(values.Ring.max) }
}

function describe(mode, amount) {
  if (mode === 'Ring') return '×' + fmt(2 ** amount, 3)
  return (amount > 0 ? '+' : '') + fmt(amount) + ' ' + values[mode].unit
}

// Every move starts from the original shape, so even a clipped stroke
// can come back to exactly where it started. Hold and silence stay put.
export function offset(field, value, amount) {
  if (field === values.Ring)
    return value > field.limit ? value : clamp(value * 2 ** amount, 1, field.limit)
  if (field === values.Phase) {
    const phase = value + amount
    return Math.abs(phase) <= 180 ? phase : ((((phase + 180) % 360) + 360) % 360) - 180
  }
  return clamp(value + amount, field.min, field.max)
}

export function rangeBrush(m) {
  const v = state(m)
  const { first, last, name } = range(v)
  const mode = v.mode
  const field = values[mode]
  const frame = fieldIndex(m)
  const base = Array.from({ length: last - first + 1 }, (_, j) => field.get(m, first + j))
  const move = (amount) => {
    editor.session.reshape(m, (x) => {
      base.forEach((value, j) => {
        if (field === values.Level && value === field.min) return
        const next = offset(field, value, amount)
        field.set(x, x.points[frame], first + j, next)
      })
    })
    read(mode + ' ' + name, describe(mode, amount))
  }
  return {
    move,
    adjust(q) {
      move((-q.travel('y').dy * steps[mode].travel) / 0.96)
    }
  }
}

export function rangeInspector(m) {
  const v = state(m)
  const label = span()
  const nudge = (direction) =>
    short(direction > 0 ? 'Increase selected partials' : 'Decrease selected partials', '', () =>
      rangeBrush(m).move(direction * steps[v.mode].step)
    )
  const down = nudge(-1),
    up = nudge(1)
  const assign = short('Replace the group with the selection', 'Set group', () => {
    editor.session.reshape(m, (x) => bank.mask(x, 'Range', v.anchor, v.i))
  })
  const seed = short('Set selected rings to 500 ms', '500 ms', () => {
    const { first, last } = range(v)
    editor.session.reshape(m, (x) => {
      for (let i = first; i <= last; i++) bank.setRing(x, i, 500)
    })
  })
  const changes = row('', down, up)
  const clear = short('Keep partial under the cursor', 'Deselect', () => choose(m, v.i))
  const strip = row('bank-inspect range-inspect', label, changes, seed, assign, clear)
  return live(strip, (n) => {
    n.hidden = v.i === v.anchor
    if (n.hidden) return
    const { first, last } = range(v)
    const held =
      v.mode === 'Ring' &&
      !data(m)
        .rings?.slice(first, last + 1)
        .some(Boolean)
    seed.hidden = !held
    changes.hidden = v.mode === 'Group' || held
    label.textContent = 'Partials ' + range(v).name
    if (changes.hidden) return
    const { step } = steps[v.mode]
    down.textContent = describe(v.mode, -step)
    up.textContent = describe(v.mode, step)
  })
}
