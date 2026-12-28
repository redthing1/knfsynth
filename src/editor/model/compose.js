import { canFeed } from './oscillators.js'
import {
  labels,
  defs,
  synths,
  effectsFor,
  motionTargets,
  operations,
  colors,
  fixed,
  canDrive,
  limits,
  shapes,
  carries
} from '../../knf/patch/catalog.js'
import { blockedSources, copyMovement, pasteMovement } from './movements.js'
import { create } from './create.js'
import { chain, insert } from './chain.js'
import { groups } from './groups.js'
import {
  uid,
  incoming,
  chainNodes,
  lookup,
  unique,
  partOf,
  spec,
  targetTypes,
  modules,
  read as patchRead
} from './patch.js'

// Structure edits act on plain patch data. Views reference IDs only.
function addMod(p, kind = 'env', name, options = {}) {
  const m = create(kind, uid(p), unique(p.mods, name || labels[kind]), {
    color: colors[p.mods.length % colors.length],
    ...options
  })
  p.mods.push(m)
  return m
}

function addPart(p, kind = 'osc', name = '', pad = '', src = {}, amp = {}) {
  const b = create('part', uid(p), unique(p.parts, name || 'Part'), { pad })
  b.amp = create(
    'amp',
    uid(p),
    'Amp',
    p.device === 'Drum' ? { d: 150, s: 0, length: 450, r: 45, ...amp } : amp
  )
  p.parts.push(b)
  addSource(p, b, kind, src)
  return b
}

function addSource(p, b, kind = 'osc', options = {}, to) {
  const m = create(
    kind,
    uid(p),
    unique(b.sources, labels[kind]),
    kind === 'take' && b.pad ? { track: 0, ...options } : options
  )
  if (to) {
    m.to = to.id
    m.level = 0
  }
  b.sources.push(m)
  return m
}

function route(p, src, target, key, amount, via = '', details = {}) {
  const from = src.id || src,
    to = target.id || target
  const node = lookup(p, to)
  const span = targetTypes.has(node?.kind) && spec(p, node, key)?.span
  if (!span) throw Error('This value has no modulation input')
  const canSend = (id) => p.mods.some((m) => m.id === id) || fixed.some((m) => m.id === id)
  if (!canSend(from) || (via && !canSend(via.id || via))) throw Error('Unknown modulation source')
  const blocked = blockedSources(p, node)
  if (blocked.has(from) || blocked.has(via.id || via))
    throw Error('That would feed a movement back into itself')
  const found = p.links.find((l) => l.from === from && l.to === to && l.key === key)
  if (found) return found
  // a blank operand should pass its first input at full strength.
  const direct = node.kind === 'combine' && !node[key] && !incoming(p, to, key).length
  const l = create('route', uid(p), 'Route', {
    from,
    to,
    key,
    amount: amount ?? (direct ? span : span * 0.2),
    via: via.id || via,
    ...details
  })
  p.links.push(l)
  return l
}

function multiplyVia(p, link, factor) {
  if (!link.via) throw Error('Choose a depth source first')
  if (factor && blockedSources(p, lookup(p, link.to)).has(factor.id || factor))
    throw Error('That would feed a movement back into itself')
  if (!factor) factor = addMod(p, 'macro', 'Depth', { value: 100 })
  const product = addMod(p, 'combine', 'Product', {
    operation: Object.keys(operations).indexOf('multiply')
  })
  route(p, link.via, product, 'left')
  route(p, factor, product, 'right')
  link.via = product.id
  return product
}

function addEvent(p, step, values = {}) {
  const e = create('event', uid(p), 'Strike', { step, pad: '', alt: false, holds: {}, ...values })
  p.seq.events.push(e)
  return e
}

function addPad(p, name, key, main = 'Centre', alt = 'Ghost', choke = '') {
  const pad = create('pad', uid(p), unique(p.pads, name), { key, note: key, main, alt, choke })
  p.pads.push(pad)
  return pad
}
function setLanes(p, lanes) {
  while (lanes.length && !lanes.at(-1)) lanes.pop()
  if (lanes.length) p.automation = lanes
  else delete p.automation
}
// slot numbers belong to a patch. copying a source or changing display
// order must never reassign a lane that the host is already automating.
function publish(p, macro, slot) {
  if (macro.kind !== 'macro' || !p.mods.includes(macro)) throw Error('Choose a macro')
  if (!Number.isInteger(slot) || slot < 0 || slot > limits.macroSlots)
    throw Error('Invalid host slot')
  const owner = p.automation?.[slot - 1]
  if (owner && owner !== macro.id) throw Error('Host slot already in use')
  setLanes(
    p,
    Array.from({ length: limits.macroSlots }, (_, i) => {
      if (i + 1 === slot) return macro.id
      const id = p.automation?.[i]
      return id === macro.id ? '' : id || ''
    })
  )
}

function clean(p) {
  const known = new Map(modules(p).map((m) => [m.id, m]))
  const src = new Set([...p.mods, ...fixed].map((m) => m.id))
  for (const b of p.parts) {
    if (b.output && !groups.destination(p, b)) delete b.output
    if (b.rule && known.get(b.rule)?.kind !== 'repeat') delete b.rule
    const sources = new Map(b.sources.map((m) => [m.id, m]))
    for (const m of b.sources) {
      if (m.to && !canFeed(b, m, sources.get(m.to))) m.to = ''
      for (const v of Object.values(m.variants || {})) {
        if (v.to && !sources.has(v.to)) v.to = ''
        v.outgoing = v.outgoing.filter((id) => sources.has(id))
      }
    }
  }
  if (p.automation)
    setLanes(
      p,
      p.automation.map((id) => (known.get(id)?.kind === 'macro' ? id : ''))
    )
  const connected = (l) => {
    if (!src.has(l.via)) l.via = ''
    return src.has(l.from)
  }
  p.links = p.links.filter((l) => connected(l) && !!defs[known.get(l.to)?.kind]?.[l.key]?.span)
  // A controller can be removed while its destination engine is parked.
  // Retire that connection and just its own stroke exceptions together.
  const saved = new Set()
  for (const m of known.values())
    for (const v of Object.values(m.variants || {})) {
      v.parked = v.parked.filter(connected)
      for (const r of v.parked) saved.add(r.id)
      for (const fields of Object.values(v.locals))
        for (const field of Object.keys(fields)) {
          const id = field.split('.')[0]
          if (id !== v.id && !saved.has(id)) delete fields[field]
        }
    }
  for (const l of p.links) known.set(l.id, l)
  for (const [scope, locals] of Object.entries(p.local)) {
    for (const field of Object.keys(locals)) {
      const [id, k] = field.split('.'),
        m = known.get(id)
      const b = m && partOf(p, m.kind === 'route' ? m.to : id)
      if (!b?.pad || b.pad !== scope.slice(0, -1) || (!spec(p, m, k) && shapes[m.kind]?.key !== k))
        delete locals[field]
    }
    if (!Object.keys(locals).length) delete p.local[scope]
  }
  for (const ev of p.seq.events)
    for (const id of Object.keys(ev.holds)) if (!known.has(id)) delete ev.holds[id]
  if (p.views) {
    const ids = new Set([...known.keys(), ...saved, ...p.pads.map((x) => x.id)])
    for (const v of p.views) v.fields = v.fields.filter((path) => ids.has(path.split('.')[0]))
    p.views = p.views.filter(
      (v) => v.fields.length && (!v.pad || p.pads.some((d) => d.id === v.pad))
    )
  }
}

function remove(p, m) {
  if (groups.lanes(p).includes(m)) {
    groups.remove(p, m)
    clean(p)
    return true
  }
  const b = partOf(p, m.id)
  const list = chain.isInsert(m)
    ? chain.locate(p, m)?.fx
    : [p.parts, p.mods, p.links, p.seq.events, b?.sources].find((a) => a?.includes(m))
  if (
    !list ||
    (list === b?.sources && list.length < 2) ||
    (list === p.parts && p.parts.filter((t) => t.pad === b.pad).length < 2)
  )
    return false
  list.splice(list.indexOf(m), 1)
  clean(p)
  return true
}

function replace(p, m, kind) {
  const b = partOf(p, m.id)
  if (kind === m.kind) return
  const group = synths.includes(kind)
    ? b?.sources
    : effectsFor(b).includes(kind) && effectsFor(b).includes(m.kind)
      ? chainNodes(b?.fx || p.bus)
      : null
  if (!group?.includes(m)) throw Error('Cannot exchange these modules')
  // Park incompatible settings and assignments under the stable module id.
  const variants = m.variants || {}
  const { variants: skip, ...saved } = m
  const stored = variants[kind],
    next = create(
      kind,
      m.id,
      unique(
        group.filter((x) => x !== m),
        labels[kind]
      ),
      stored || (kind === 'take' && b?.pad ? { track: 0 } : {})
    )
  const common = (key) => carries(m.kind, kind, key)
  for (const key of Object.keys(defs[kind])) if (common(key)) next[key] = m[key]
  // Audio links to noise have no meaning. Restore both directions if the
  // old engine returns and nobody has reconnected the source since.
  if (canDrive(next) && canDrive(m)) next.to = m.to
  const parked = p.links.filter((l) => l.to === m.id && !common(l.key))
  if (parked.length) p.links = p.links.filter((l) => !parked.includes(l))
  const outgoing = !canDrive(next) ? group.filter((o) => o.to === m.id).map((o) => o.id) : []
  const locals = {}
  for (const [scope, fields] of Object.entries(p.local)) {
    for (const [field, v] of Object.entries(fields)) {
      const [id, k] = field.split('.')
      if ((id === m.id && !common(k)) || parked.some((l) => l.id === id)) {
        ;(locals[scope] ||= {})[field] = v
        delete fields[field]
      }
    }
  }
  variants[m.kind] = { ...saved, parked, locals, outgoing }
  if (stored) {
    for (const l of stored.parked || []) if (!p.links.some((x) => x.id === l.id)) p.links.push(l)
    for (const [scope, fields] of Object.entries(stored.locals || {}))
      Object.assign((p.local[scope] ||= {}), fields)
    for (const id of stored.outgoing || []) {
      const op = group.find((t) => t.id === id)
      if (op && !op.to) op.to = m.id
    }
    delete next.parked
    delete next.locals
    delete next.outgoing
    delete variants[kind]
  }
  Object.keys(m).forEach((k) => delete m[k])
  Object.assign(m, next, { variants })
  clean(p)
}

function removePad(p, d) {
  if (p.pads.length <= 1 || !p.pads.includes(d)) return false
  p.pads.splice(p.pads.indexOf(d), 1)
  p.parts = p.parts.filter((b) => b.pad !== d.id)
  p.seq.events = p.seq.events.filter((e) => e.pad !== d.id)
  clean(p)
  return true
}
// A response carries its shape and secondary controller across units.
// The new amount is a fraction of the new destination's usable span.
function copyResponse(p, l, scope = '') {
  const span = spec(p, lookup(p, l.to), l.key).span
  const read = (k) => patchRead(p, l, k, scope)
  return {
    ...copyMovement(p, l.from, l.via),
    amount: read('amount') / span,
    scale: read('scale'),
    follow: read('follow'),
    curve: read('curve'),
    viaAmount: read('viaAmount')
  }
}

function responseValues(p, data, target, key) {
  return {
    amount: data.amount * spec(p, target, key).span,
    scale: data.scale,
    follow: partOf(p, target.id) || motionTargets.includes(target.kind) ? 0 : (data.follow ?? 0),
    viaAmount: data.viaAmount,
    curve: data.curve
  }
}

function pasteResponse(p, data, target, key) {
  const { source, via } = pasteMovement(p, data)
  const values = responseValues(p, data, target, key)
  const link = route(p, source, target, key, values.amount, via)
  return Object.assign(link, values, { via })
}

export {
  uid,
  addMod,
  addPart,
  addSource,
  addPad,
  addEvent,
  insert,
  route,
  multiplyVia,
  publish,
  remove,
  clean,
  replace,
  removePad,
  copyResponse,
  responseValues,
  pasteResponse
}
