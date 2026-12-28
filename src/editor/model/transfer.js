import { defs } from '../../knf/patch/catalog.js'
import { choke } from './choke.js'
import { addPad, uid } from './compose.js'
import { copy, unique, constituents, chainNodes } from './patch.js'

const contents = (parts) => parts.flatMap((b) => [b, ...constituents(b)])
const variants = (parts, bus = []) =>
  [...contents(parts), ...chainNodes(bus)].flatMap((m) => Object.values(m.variants || {}))

function applyStroke(nodes, fields) {
  if (!fields) return
  const byId = new Map(nodes.map((m) => [m.id, m]))
  for (const [address, value] of Object.entries(fields)) {
    const [id, key] = address.split('.')
    const node = byId.get(id)
    if (node) node[key] = typeof value === 'object' ? copy(value) : value
  }
}

// use the same stroke when switching to a parked engine later.
function flattenStroke({ parts, links, bus }, scope, fields) {
  applyStroke([...contents(parts), ...links], fields)
  const parked = []
  for (const v of variants(parts, bus)) {
    applyStroke([v, ...v.parked], v.locals[scope])
    v.locals = {}
    parked.push(...v.parked)
  }
  return parked
}

function forStroke({ parts, links, mods, strokes }, scope) {
  if (!['shared', 'A', 'B'].includes(scope)) throw Error('Choose a stroke')
  const data = copy({ parts, links, mods, strokes: {} })
  const id = scope === 'shared' ? '' : parts[0].pad + scope
  flattenStroke(data, id, strokes[scope])
  return data
}

function copyParts(p, parts, scope = 'both') {
  const pad = parts[0]?.pad
  if (!parts.length || parts.some((b) => b.pad !== pad)) throw Error('Choose parts from one pad')

  // all selected parts can refer to the same modulation source or repeat.
  const owned = new Set(contents(parts).map((m) => m.id))
  const links = p.links.filter((l) => owned.has(l.to))
  for (const l of links) owned.add(l.id)
  const saved = variants(parts)
  const parked = saved.flatMap((v) => v.parked)
  const uses = new Set([...links, ...parked].flatMap((l) => [l.from, l.via]))
  for (const part of parts) if (part.rule) uses.add(part.rule)

  const strokes = {}
  if (pad) {
    for (const suffix of ['A', 'B']) {
      const locals = p.local[pad + suffix] || {}
      for (const [field, value] of Object.entries(locals))
        if (owned.has(field.split('.')[0])) (strokes[suffix] ||= {})[field] = value
    }
  }

  const data = { parts, strokes, links, mods: p.mods.filter((m) => uses.has(m.id)) }
  if (scope !== 'both') return forStroke(data, scope)

  // a shared copy can outlive its source patch. keep the names only when
  // choosing a stroke could change the result, including a parked engine.
  if (pad && (strokes.A || strokes.B || saved.some((v) => Object.keys(v.locals).length))) {
    const d = p.pads.find((d) => d.id === pad)
    data.strokeNames = [d.main, d.alt]
  }
  return copy(data)
}

function paste(p, bundle, pad = '', share = false) {
  if (!pad && bundle.strokeNames) throw Error('Choose a stroke')
  const { parts, links, mods, strokes } = copy(bundle)
  const ids = new Map(),
    saved = variants(parts),
    connections = [...links, ...saved.flatMap((v) => v.parked)]
  function renew(m) {
    ids.set(m.id, uid(p))
    m.id = ids.get(m.id)
  }
  for (const m of [...contents(parts), ...connections]) renew(m)
  // A saved engine shares the active slot's ID. Its assignments have
  // their own IDs. Remap both before copying either stroke's settings.
  function restore(target, suffix, fields) {
    if (!pad) return
    for (const [field, value] of Object.entries(fields)) {
      const [id, key] = field.split('.')
      if (ids.has(id)) (target[pad + suffix] ||= {})[ids.get(id) + '.' + key] = value
    }
  }
  for (const v of saved) {
    v.id = ids.get(v.id)
    v.outgoing = v.outgoing.map((id) => ids.get(id)).filter(Boolean)
    const old = v.locals
    v.locals = {}
    for (const [scope, fields] of Object.entries(old)) restore(v.locals, scope.slice(-1), fields)
  }
  for (const s of [...parts.flatMap((b) => b.sources), ...saved])
    if (s.to) s.to = ids.get(s.to) || ''
  for (const m of mods) {
    if (share && p.mods.some((t) => t.id === m.id)) continue
    renew(m)
    // a printed return belongs to its host track. a new rule plays the steps.
    if (m.kind === 'repeat') m.channel = 0
    m.name = unique(p.mods, m.name)
    p.mods.push(m)
  }
  for (const l of connections) {
    l.from = ids.get(l.from) || l.from
    l.via = ids.get(l.via) || l.via
    l.to = ids.get(l.to)
  }
  p.links.push(...links)
  for (const part of parts) {
    part.name = unique(
      p.parts.filter((b) => b.pad === pad),
      part.name
    )
    part.pad = pad
    if (part.rule) part.rule = ids.get(part.rule) || part.rule
    p.parts.push(part)
  }
  for (const [suffix, fields] of Object.entries(strokes)) restore(p.local, suffix, fields)
  return parts[0]
}

function copyPad(p, d) {
  return {
    ...copyParts(
      p,
      p.parts.filter((b) => b.pad === d.id)
    ),
    pad: copy(d)
  }
}

function nextKey(p, start = 36) {
  const used = new Set(p.pads.map((d) => d.key))
  for (let i = 0; i < 97; i++) {
    const key = 12 + ((start - 12 + i) % 97)
    if (!used.has(key)) return key
  }
  throw Error('No free key')
}

function pastePad(p, data, share = false) {
  const d = data.pad
  const pad = addPad(p, d.name, nextKey(p, d.key), d.main, d.alt)
  choke.set(pad, d.choke, d.chokeMode)
  for (const k of Object.keys(defs.pad)) pad[k] = d[k]
  paste(p, data, pad.id, share)
  return pad
}

export { flattenStroke, forStroke, copyParts, paste, copyPad, pastePad, nextKey }
