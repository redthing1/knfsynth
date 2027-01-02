import { defs } from '../../knf/patch/catalog.js'
import { midi } from '../fabric/parameter.js'
import { read, clamp, address, partEnabled } from './patch.js'

function zone(patch, b, alt, key) {
  const scope = b.pad ? b.pad + (alt ? 'B' : 'A') : ''
  if (!partEnabled(b, patch.local[scope])) return
  return {
    left: b.pad ? key : b.keyLow,
    right: b.pad ? key : b.keyHigh,
    bottom: read(patch, b, 'velLow', scope),
    top: read(patch, b, 'velHigh', scope)
  }
}

// Shared edits the base curve, but a test note still plays a specific stroke.
function settings(s, b, velocity) {
  if (!b.pad) return b
  const scope =
    s.local || (velocity == null ? '' : b.pad + (velocity <= s.padData.altMax ? 'B' : 'A'))
  if (!s.p.local[scope]) return b
  return Object.fromEntries(Object.keys(defs.part).map((k) => [k, read(s.p, b, k, scope)]))
}

function missed(b, key, velocity) {
  if (key != null) {
    if (key < b.keyLow) return 'Key ≥ ' + midi(b.keyLow)
    if (key > b.keyHigh) return 'Key ≤ ' + midi(b.keyHigh)
  }
  if (velocity != null) {
    if (velocity < b.velLow) return 'Velocity ≥ ' + b.velLow
    if (velocity > b.velHigh) return 'Velocity ≤ ' + b.velHigh
  }
  return ''
}

function accepts(s, { pad, key, alt, velocity }) {
  if (!s.kit) return true
  const target = s.padData
  if (pad ? pad !== target.id : key !== target.key) return false
  // A forced stroke outside its MIDI range cannot be replayed in Shared.
  const mapped = velocity <= target.altMax
  return (pad ? alt : mapped) === (s.local ? s.scope === 'B' : mapped)
}

function overlap(a, b) {
  const left = Math.max(a.left, b.left)
  const right = Math.min(a.right, b.right)
  const bottom = Math.max(a.bottom, b.bottom)
  const top = Math.min(a.top, b.top)
  if (left <= right && bottom <= top) return { left, right, bottom, top }
}

const closest = (z, key, v) => ({
  key: clamp(key, z.left, z.right),
  v: clamp(v, z.bottom, z.top)
})

// prefer pitch over touch, keeping both inside one sounding part.
function nearest({ patch, parts, player }, key, v, alt) {
  const zones = parts.map((b) => zone(patch, b, alt, key)).filter(Boolean)
  const needs = player && zone(patch, player, alt, key)
  const shared = needs && zones.map((z) => overlap(z, needs)).filter(Boolean)
  let best = Infinity
  let result = { key, v }
  for (const z of shared?.length ? shared : zones) {
    const note = closest(z, key, v)
    const distance = 128 * Math.abs(note.key - key) + Math.abs(note.v - v)
    if (distance < best) {
      result = note
      best = distance
    }
  }
  return result
}

// one key can play several linked parts. add a key only when a split
// or a different pad prevents the previous ones from opening the path.
function along(patch, path, key, v, alt) {
  const notes = []
  for (const part of path) {
    const pad = part.kind === 'pad' ? part : patch.pads.find((d) => d.id === part.pad)
    const bounds =
      part === pad
        ? { left: pad.key, right: pad.key, bottom: 1, top: 127 }
        : zone(patch, part, alt, pad?.key ?? key)
    if (!bounds) continue
    const shared = notes.find((n) => n.pad === pad && overlap(n.bounds, bounds))
    if (shared) shared.bounds = overlap(shared.bounds, bounds)
    else notes.push({ pad, bounds })
  }
  return notes.map((n) => ({ pad: n.pad?.id ?? '', ...closest(n.bounds, key, v) }))
}

function preview(candidate, key, v, alt) {
  const { patch, path, pad } = candidate
  if (path?.length) {
    const notes = along(patch, path, key, v, alt)
    if (notes.length) return notes
  }
  return [{ pad: pad?.id ?? '', ...nearest(candidate, key, v, alt) }]
}

// Ranges apply to every part. The same constraints govern the plot, dials,
// keyboard entry and a kept control on Strip.
const edges = { velLow: 'velHigh', velHigh: 'velLow', keyLow: 'keyHigh', keyHigh: 'keyLow' }
const pitched = (part) => part.keyLow > 0 || part.keyHigh < 127 || part.keyRole > 0

function limits(s, b, key, both = false) {
  const d = defs.part[key],
    high = key.endsWith('High'),
    other = edges[key]
  const ends = [both ? b[other] : s.val(b, other)]
  if (b.pad && (both || !s.local))
    for (const suffix of ['A', 'B']) {
      const scope = b.pad + suffix
      if (both || !s.has(b, key, scope)) ends.push(read(s.p, b, other, scope))
    }
  return high ? [Math.max(...ends), d.max] : [d.min, Math.min(...ends)]
}

function axis(key) {
  const pitch = key.startsWith('key')
  const prefix = pitch ? 'key' : 'vel'
  return {
    low: prefix + 'Low',
    high: prefix + 'High',
    first: defs.part[prefix + 'Low'].min,
    fade: pitch ? 'keyFade' : 'fade',
    other: pitch ? 'vel' : 'key'
  }
}

// A hard split needs two strikes. A fade also needs its centre and
// the first full-strength strike. Matching fades share the same run.
function comparisons(s, d) {
  const runs = []
  const group = s.group

  function edge(outside, inside, fade) {
    const step = Math.sign(inside - outside)
    const first = outside + step
    if (!fade) {
      runs.push(step > 0 ? [outside, first] : [first, outside])
      return
    }

    const full = outside + step * Math.min(fade + 1, Math.abs(inside - outside))
    const middle = Math.floor((outside + full) / 2)
    runs.push([outside, first, middle, full].sort((a, b) => a - b))
  }

  // In Shared only offer values that can reach the stroke over MIDI.
  function include(scope, first, last) {
    for (const part of group) {
      const low = read(s.p, part, d.low, scope)
      const high = read(s.p, part, d.high, scope)
      const fade = read(s.p, part, d.fade, scope)
      if (low > first && low <= last) edge(low - 1, Math.min(high, last), fade)
      if (high >= first && high < last) edge(high + 1, Math.max(low, first), fade)
    }
  }

  const pad = s.padData
  if (pad && !s.local) {
    const split = pad.altMax
    if (split > 0 && split < 127) runs.push([split, split + 1])
    include(pad.id + 'B', 1, split)
    include(pad.id + 'A', split + 1, 127)
  } else include(s.local, d.first, 127)

  const result = []
  for (const run of runs.sort((a, b) => a[0] - b[0])) {
    const previous = result.at(-1)
    const joined = previous && previous.at(-1) >= run[0] ? result.pop() : []
    result.push([...new Set([...joined, ...run])].sort((a, b) => a - b))
  }
  return result
}

// two adjoining ranges can share a boundary. a fade changes both edges,
// so offer it only when this is the only seam on either part.
function pair(s, b, key, d) {
  const val = (m, k) => s.val(m, k)
  const peers = s.group.filter((t) =>
    ['Low', 'High'].every((k) => val(t, d.other + k) === val(b, d.other + k))
  )
  const width = val(b, d.fade)
  const left = key === d.high || (key === d.fade && val(b, d.low) === d.first)
  const inner = left ? d.high : d.low
  const outer = left ? d.low : d.high
  const edge = val(b, inner)
  const offset = (left ? 1 : -1) * (1 - width)
  const adjacent = peers.filter((t) => t !== b && val(t, outer) === edge + offset)
  if (adjacent.length !== 1 || peers.some((t) => t !== b && val(t, inner) === edge)) return null

  const peer = adjacent[0]
  if (val(peer, d.fade) !== width) return null
  const low = left ? b : peer
  const high = left ? peer : b
  if (width || key === d.fade) {
    if (val(low, d.low) !== d.first || val(high, d.high) !== 127) return null
    if (val(low, d.high) >= 127 || val(high, d.low) <= d.first) return null
  }
  return { low, high, width }
}

function join(s, d, split, key, value) {
  const { low, high, width } = split
  const a = s.param(low, d.high)
  const b = s.param(high, d.low)
  if (key === d.fade) {
    // keep the same seam when widening, narrowing or returning to zero.
    const middle = Math.floor((a.value + b.value - 1) / 2)
    const size = Math.min(value, 2 * (middle - d.first) + 1, 2 * (126 - middle))
    const end = middle + Math.ceil(size / 2)
    const start = end + 1 - size
    if (a.clamp(end) !== end || b.clamp(start) !== start) return

    a.set(end)
    b.set(start)
    s.param(low, d.fade).set(size)
    s.param(high, d.fade).set(size)
  } else {
    const end = key === d.high ? value : value + width - 1
    const min = Math.max(a.clamp(d.first), b.clamp(d.first) + width - 1, d.first + width)
    const max = Math.min(a.clamp(127), b.clamp(127) + width - 1, 126)
    if (min > max) return
    const next = clamp(end, min, max)
    a.set(next)
    b.set(next + 1 - width)
  }
}

function bind(s, b, key, p) {
  const d = axis(key)
  if (key !== d.fade && !edges[key]) return
  const normalize = p.clamp.bind(p)
  const set = p.set.bind(p)
  if (edges[key]) p.clamp = (x) => clamp(normalize(x), ...limits(s, b, key))

  p.set = (x, external) => {
    if (external || !s.linkRanges || s.settingRange) return set(x, external)
    const v = p.clamp(x)
    if (v === p.value) return
    const split = pair(s, b, key, d)
    if (!split) return set(v)

    const multi = s.multi
    s.settingRange = true
    s.multi = true
    try {
      s.touch('Move ' + split.low.name + ' / ' + split.high.name + ' split')
      join(s, d, split, key, v)
    } finally {
      s.settingRange = false
      s.multi = multi
      if (!multi && !p.editing) s.finish()
    }
  }
}

function restore(p, b, k, scope) {
  const map = p.local[scope]
  if (!map) return
  delete map[address(b, k)]
  const other = edges[k]
  if (!other) return
  const v = read(p, b, other, scope)
  if (k.endsWith('High') ? v > b[k] : v < b[k]) delete map[address(b, other)]
}

export const ranges = {
  bind,
  edges,
  axis,
  limits,
  restore,
  comparisons,
  pitched,
  nearest,
  along,
  preview,
  settings,
  missed,
  accepts
}
