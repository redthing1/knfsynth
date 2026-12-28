import {
  audioLinks,
  canDrive,
  defs,
  stackControls,
  tableTravel,
  variationCells
} from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { bipolar } from './patch.js'

// moving a chain to the stereo bus preserves settings for the return trip.
// the bus receives a mix and has no played note for key tracking.
export function available(s, m, key) {
  return !defs[m.kind]?.[key]?.noteOnly || s.owners.has(m.id)
}

// each operation is monotone in one input while the other is fixed.
// testing the four corners bounds the result, even across negative depths.
function corners(a, b, apply) {
  const values = []
  for (const x of a) for (const y of b) values.push(apply(x, y))
  return [Math.min(...values), Math.max(...values)]
}

export function inputRange(s, m, key, cache = new Map()) {
  let low = 0,
    high = 0
  for (const link of s.targets.get(m.id + '.' + key) ?? []) {
    const change = amounts(s, link, cache)
    if (!change) continue
    low += change[0]
    high += change[1]
  }
  // the player clamps after summing every assignment to this input.
  return [low, high].map((amount) => math.modulate(m.kind, key, m[key], amount))
}

export function sourceRange(s, m, cache = new Map()) {
  if (!m) return [1, 1]
  if (m.on === 0) return [0, 0]
  if (m.kind === 'macro') return [m.value * 0.01, m.value * 0.01]
  if (m.kind === 'variation') {
    const offsets = variationCells.slice(0, m.slots).map((key) => m[key] * 0.01)
    return [Math.min(...offsets), Math.max(...offsets)]
  }
  if (m.kind !== 'combine') return [bipolar(m) ? -1 : 0, 1]

  if (!cache.has(m)) {
    const a = inputRange(s, m, 'left', cache)
    const b = inputRange(s, m, 'right', cache)
    const range = corners(a, b, (left, right) =>
      math.combine({ operation: m.operation, left, right })
    )
    cache.set(m, range)
  }
  return cache.get(m)
}

function amounts(s, link, cache, moving = false) {
  const source = s.byId.get(link.from)
  if (!s.val(link, 'on') || source.on === 0) return

  // a dial shows the travel available when turning its assigned macro.
  // inside a combined expression the same macro has a known setting.
  const full = moving && source.kind === 'macro'
  const range = full ? [0, 1] : sourceRange(s, source, cache)
  const via = sourceRange(s, s.byId.get(link.via), cache)
  const amount = s.val(link, 'amount')
  const values = {
    scale: s.val(link, 'scale'),
    curve: s.val(link, 'curve'),
    via: link.via,
    viaAmount: s.val(link, 'viaAmount')
  }
  return corners(
    range,
    via,
    (x, depth) => amount * math.response(values, x, depth, bipolar(source))
  )
}

export function reach(s, link) {
  const target = s.byId.get(link.to)
  if (!available(s, target, link.key) || s.val(target, 'on') === 0) return
  const change = amounts(s, link, new Map(), true)
  if (!change) return
  const base = s.val(target, link.key)
  const apply = (a) => math.modulate(target.kind, link.key, base, a)
  return [Math.min(base, apply(change[0])), Math.max(base, apply(change[1]))]
}

export function hasLevel(s, m, key = 'level') {
  if (s.val(m, key) > 0) return true
  const links = s.targets.get(m.id + '.' + key)
  return !!links?.some((l) => reach(s, l)?.[1] > 0)
}

export function oscillatorUse(s, m, key) {
  if (!canDrive(m)) return
  if (key === 'depth' && !m.to) return { idle: true, label: 'No target' }
  const mode = m.to && audioLinks[s.val(m, 'link')]
  if (mode && key === 'depth') return { label: mode.short + ' → ' + s.byId.get(m.to).name }
  if (mode && key === 'level') return { label: 'Direct to amp' }
  if (m.kind === 'table' && Object.hasOwn(tableTravel, key)) {
    if (key === 'clock' || key === 'reverse') return
    if (s.val(m, 'clock') === 3) return { idle: true, label: 'Scan is manual' }
    if (key === 'fade' && s.val(m, 'clock') !== 1) return { idle: true, label: 'Loop only' }
  }
  if (!Object.hasOwn(stackControls, key)) return
  if (key === 'wander') return
  if (key === 'wanderRate') {
    if (!s.val(m, 'wander') && !s.targets.has(m.id + '.wander'))
      return { idle: true, label: 'Wander is off' }
    return
  }
  const voices = s.val(m, 'unison')
  if (key !== 'unison' && voices === 1) return { idle: true, label: 'One voice' }
  if (key === 'spacing' && voices < 4)
    return { idle: true, label: 'Add an inner pair with four or more voices' }
  const clock = mode?.id === 'sync'
  if (mode && (clock || key === 'stereo')) {
    const audible = hasLevel(s, m)
    return {
      idle: !audible,
      label: audible ? 'Direct only' : clock ? 'Sync uses centre pitch' : 'Direct is off'
    }
  }
}
