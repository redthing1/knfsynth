import { defs } from '../../knf/patch/catalog.js'
import { read, clamp, address, partEnabled } from './patch.js'

// Prefer pitch over touch, but keep both inside the same sounding part.
// A silent player in another part also needs to receive the note.
function nearest({ patch, pad, parts, player }, key, v, alt) {
  const scope = pad ? pad.id + (alt ? 'B' : 'A') : ''
  const enabled = (b) => partEnabled(b, patch.local[scope])
  function zone(b) {
    return {
      left: pad ? key : b.keyLow,
      right: pad ? key : b.keyHigh,
      bottom: read(patch, b, 'velLow', scope),
      top: read(patch, b, 'velHigh', scope)
    }
  }
  function point(limit) {
    let best = Infinity,
      result
    for (const b of parts) {
      if (!enabled(b)) continue
      const z = zone(b)
      if (limit) {
        z.left = Math.max(z.left, limit.left)
        z.right = Math.min(z.right, limit.right)
        z.bottom = Math.max(z.bottom, limit.bottom)
        z.top = Math.min(z.top, limit.top)
        if (z.left > z.right || z.bottom > z.top) continue
      }
      const pitch = clamp(key, z.left, z.right)
      const velocity = clamp(v, z.bottom, z.top)
      const distance = 128 * Math.abs(pitch - key) + Math.abs(velocity - v)
      if (distance >= best) continue
      result = { key: pitch, v: velocity }
      best = distance
      if (!distance) break
    }
    return result
  }
  const required = player && enabled(player) ? zone(player) : undefined
  return (required && point(required)) ?? point() ?? { key, v }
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

// a comparison plays the values on either side of a change. in Shared,
// a stroke's own ranges only apply on its side of the MIDI split.
function thresholds(s, d) {
  const cuts = new Set()
  const group = s.group
  function include(scope, first, last) {
    for (const part of group) {
      const low = read(s.p, part, d.low, scope)
      const end = read(s.p, part, d.high, scope) + 1
      if (low > first && low <= last) cuts.add(low)
      if (end > first && end <= last) cuts.add(end)
    }
  }

  const pad = s.padData
  if (pad && !s.local) {
    const split = pad.altMax
    if (split > 0 && split < 127) cuts.add(split + 1)
    include(pad.id + 'B', 1, split)
    include(pad.id + 'A', split + 1, 127)
  } else include(s.local, d.first, 127)
  return [...cuts].sort((a, b) => a - b)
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

export const ranges = { bind, edges, axis, limits, restore, thresholds, pitched, nearest }
