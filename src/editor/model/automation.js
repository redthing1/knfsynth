import { automatable, carries, limits } from '../../knf/patch/catalog.js'
import { address, lookup } from './patch.js'

// a macro's only control is implicit in its saved slot.
export function hostPath(m, key) {
  if (!m || !automatable(m.kind, key) || !Number.isFinite(m[key])) return
  return m.kind === 'macro' ? m.id : address(m, key)
}

export function hostField(path) {
  const [id, key = 'value'] = path.split('.')
  return { id, key }
}

function setLanes(p, lanes) {
  while (lanes.length && !lanes.at(-1)) lanes.pop()
  if (lanes.length) p.automation = lanes
  else delete p.automation
}

// Assign once, so history and reordering never renumber live controls.
export function publishMacro(p, m, first = 0) {
  if (m?.kind !== 'macro' || p.automation?.includes(m.id)) return
  for (let i = first; i < limits.macroSlots; i++) {
    if (!p.automation?.[i]) return publish(p, m, i + 1)
  }
  m.host = false
}

// slot numbers belong to a patch. copying a source or changing display
// order must never reassign a lane that the host is already automating.
export function publish(p, m, slot, key = 'value') {
  const path = hostPath(m, key)
  if (!path || lookup(p, m.id) !== m) throw Error('Choose a shared control')
  if (!Number.isInteger(slot) || slot < 0 || slot > limits.macroSlots)
    throw Error('Invalid host slot')
  const owner = p.automation?.[slot - 1]
  if (owner && owner !== path) throw Error('Host slot already in use')
  if (m.kind === 'macro') {
    if (slot) delete m.host
    else m.host = false
  }
  setLanes(
    p,
    Array.from({ length: limits.macroSlots }, (_, i) => {
      if (i + 1 === slot) return path
      const target = p.automation?.[i]
      return target === path ? '' : target || ''
    })
  )
}

export function releasedLanes(p, m, carriesKey, parked) {
  const released = []
  p.automation?.forEach((path, i) => {
    if (!path) return
    const { id, key } = hostField(path)
    if (id === m.id && carriesKey(key)) return
    const node = id === m.id ? m : parked.find((r) => r.id === id)
    if (node) released.push({ slot: i + 1, node, key })
  })
  return released
}

export function pruneLanes(p, known, previous) {
  if (!p.automation) return
  const lanes = p.automation.map((path) => {
    if (!path) return ''
    const { id, key } = hostField(path)
    const m = known.get(id)
    if (hostPath(m, key) !== path) return ''
    // a parked control must not drive a different port with the same spelling.
    return previous?.id === id && !carries(previous.kind, m.kind, key) ? '' : path
  })
  setLanes(p, lanes)
}
