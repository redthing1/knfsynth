import { limits } from '../../knf/patch/catalog.js'
import { interval } from './assignment.js'
import { address, clamp, lookup } from './patch.js'

// Mark the bends worth keeping. Each stop is shared by all destinations.
// A control first touched later had its starting value at every earlier stop.
export function macroPath(fields, stops) {
  const last = stops.at(-1)
  const changed = fields.some(
    ({ path, start, end }) => Math.abs(end - (last?.get(path) ?? start)) > 1e-10
  )
  const columns = fields.map(({ path, start, end }) => {
    const values = [start, ...stops.map((step) => step.get(path) ?? start)]
    if (changed) values.push(end)
    return values
  })
  const canMark = changed && stops.length < limits.frames - 2
  return { columns, canMark }
}

// Marked positions on a macro are evenly spaced. A played sweep keeps
// its own timing. Both use the units of the destination’s depth control.
export function fitPath(d, values, label, times) {
  const start = values[0]
  const offsets = values.map((v) => interval(d, start, v))
  const low = Math.min(...offsets),
    high = Math.max(...offsets)
  if (high - low < 1e-10) return

  let base = start
  let scale = low < 0 && high > 0 ? 1 : 0
  let amount = Math.abs(low) > high ? low : high
  if (Math.abs(amount) > d.span + 1e-8) {
    const a = Math.min(...values),
      b = Math.max(...values)
    base = d.logPitch ? Math.sqrt(a * b) : (a + b) / 2
    scale = 1
    amount = (Math.sign(amount) * (high - low)) / 2
  }
  if (Math.abs(amount) > d.span + 1e-8 || (d.step && base % 1)) {
    if (times) return
    throw Error(label + ' exceeds the available depth')
  }
  if (times && amount < 0) {
    // A descending gesture should still point down when the curve opens.
    scale = 1
    amount = -amount
  }

  amount = clamp(amount, -d.span, d.span)
  const last = values.length - 1
  const direct = offsets.every((x, i) => Math.abs(x - (offsets[last] * i) / last) < 1e-8)
  if (!times && direct) return { base, scale, amount }
  const line = values.map((v, i) => {
    const x = interval(d, base, v) / amount
    return { at: times ? times[i] : i / last, level: clamp(scale ? (1 + x) / 2 : x) }
  })
  return { base, scale, amount, line }
}

// Put the hand back at its starting position. A shared gesture never
// moved a stroke with its own base, so it should not drive that stroke.
export function connectPath(s, p, source, { m, key, base, amount, scale, inherited }) {
  const target = p === s.p ? m : lookup(p, m.id)
  const scope = s.scopeFor(m)
  const path = address(m, key)
  if (scope) {
    const data = (p.local[scope] ||= {})
    if (inherited && base === target[key]) delete data[path]
    else data[path] = base
  } else target[key] = base

  const link = s.newConnection(source, m.id, key, p, amount)
  link.scale = scale
  const pad = s.owners.get(m.id)?.pad
  if (!scope && pad) {
    for (const stroke of ['A', 'B']) {
      const local = p.local[pad + stroke]
      if (local?.[path] != null) local[address(link, 'on')] = 0
    }
  }
  return link
}
