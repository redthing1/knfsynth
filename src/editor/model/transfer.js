import { defs } from '../../knf/patch/catalog.js'
import { collect, install, remap } from './movements.js'
import { choke } from './choke.js'
import { addPad, uid } from './compose.js'
import { copy, unique, constituents, flattenStroke } from './patch.js'

const contents = (parts) => parts.flatMap((b) => [b, ...constituents(b)])
const variants = (parts) => contents(parts).flatMap((m) => Object.values(m.variants || {}))

function forStroke({ parts, links, mods, strokes }, scope) {
  if (!['shared', 'A', 'B'].includes(scope)) throw Error('Choose a stroke')
  const data = copy({ parts, links, mods, strokes: {} })
  const id = scope === 'shared' ? '' : parts[0].pad + scope
  flattenStroke([...contents(data.parts), ...data.links], id, strokes[scope])
  return data
}

function localParts(p, parts, scope = 'both') {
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

  const network = collect(p, uses)
  const data = { parts, strokes, links: [...links, ...network.links], mods: network.mods }
  if (scope !== 'both') return forStroke(data, scope)

  // a shared copy can outlive its source patch. keep the names only when
  // choosing a stroke could change the result, including a parked engine.
  if (pad && (strokes.A || strokes.B || saved.some((v) => Object.keys(v.locals).length))) {
    const d = p.pads.find((d) => d.id === pad)
    data.strokeNames = [d.main, d.alt]
  }
  return copy(data)
}

// a destination belongs to this mixer. a matching id in another patch
// could be an entirely different group.
function copyParts(p, parts, scope = 'both') {
  const dry = parts.map((part) => {
    const b = { ...part }
    delete b.output
    delete b.sends
    return b
  })
  return localParts(p, dry, scope)
}

function paste(p, bundle, pad = '', share = false) {
  if (!pad && bundle.strokeNames) throw Error('Choose a stroke')
  const { parts, links: inputs, mods, strokes } = copy(bundle)
  // a linked duplicate still points to the original movements. copying
  // their incoming assignments would double their effect.
  const shared = share ? new Set(p.mods.map((m) => m.id)) : null
  const links = shared ? inputs.filter((link) => !shared.has(link.to)) : inputs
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
  install(p, mods, ids, share)
  remap(connections, ids)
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

function copyPad(p, d, { local = false } = {}) {
  const capture = local ? localParts : copyParts
  return {
    ...capture(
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

export { forStroke, localParts, copyParts, paste, copyPad, pastePad, nextKey }
