import { defs } from '../../knf/patch/catalog.js'
import { collect, install, remap } from './movements.js'
import { choke } from './choke.js'
import { chain } from './chain.js'
import { addPad, uid } from './compose.js'
import { copy, unique, chainNodes, constituents, flattenStroke } from './patch.js'

function contents({ parts, processor }) {
  return processor ? chainNodes([processor]) : parts.flatMap((b) => [b, ...constituents(b)])
}
const variants = (nodes) => nodes.flatMap((m) => Object.values(m.variants || {}))

function forStroke({ parts, processor, sourcePad, links, mods, strokes }, scope) {
  if (!['shared', 'A', 'B'].includes(scope)) throw Error('Choose a stroke')
  const selection = processor ? { processor } : { parts }
  const data = copy({ ...selection, links, mods, strokes: {} })
  const id = scope === 'shared' ? '' : sourcePad + scope
  flattenStroke([...contents(data), ...data.links], id, strokes[scope])
  return data
}

// take only the movements required by this selection. overlapping paths
// share one copy of their inputs, including assignments parked by an exchange.
function capture(p, selection, pad, scope) {
  const nodes = contents(selection)
  const owned = new Set(nodes.map((m) => m.id))
  const links = p.links.filter((l) => owned.has(l.to))
  for (const l of links) owned.add(l.id)
  const saved = variants(nodes)
  const parked = saved.flatMap((v) => v.parked)
  const uses = new Set([...links, ...parked].flatMap((l) => [l.from, l.via]))
  for (const part of selection.parts || []) if (part.rule) uses.add(part.rule)

  const strokes = {}
  if (pad) {
    for (const suffix of ['A', 'B']) {
      const locals = p.local[pad + suffix] || {}
      for (const [field, value] of Object.entries(locals))
        if (owned.has(field.split('.')[0])) (strokes[suffix] ||= {})[field] = value
    }
  }

  const network = collect(p, uses)
  const data = {
    ...selection,
    sourcePad: pad,
    strokes,
    links: [...links, ...network.links],
    mods: network.mods
  }
  if (scope !== 'both') return forStroke(data, scope)

  // a shared copy can outlive its source patch. keep the names only when
  // choosing a stroke could change the result, including a parked engine.
  if (pad && (strokes.A || strokes.B || saved.some((v) => Object.keys(v.locals).length))) {
    const d = p.pads.find((d) => d.id === pad)
    data.strokeNames = [d.main, d.alt]
  }
  return copy(data)
}

function localParts(p, parts, scope = 'both') {
  const pad = parts[0]?.pad
  if (!parts.length || parts.some((b) => b.pad !== pad)) throw Error('Choose parts from one pad')
  return capture(p, { parts }, pad, scope)
}

function copyInsert(p, processor, scope = 'both') {
  if (!chain.movable(processor)) throw Error('Choose an effect or a parallel chain')
  const { part } = chain.locate(p, processor)
  return capture(p, { processor }, part?.pad || '', scope)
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

function restoreSelection(p, bundle, pad, share = false) {
  if (!pad && bundle.strokeNames) throw Error('Choose a stroke')
  const data = copy(bundle)
  const { links: inputs, mods, strokes } = data
  const nodes = contents(data)
  // a linked duplicate still points to the original movements. copying
  // their incoming assignments would double their effect.
  const shared = share ? new Set(p.mods.map((m) => m.id)) : null
  const links = shared ? inputs.filter((link) => !shared.has(link.to)) : inputs
  const ids = new Map(),
    saved = variants(nodes),
    connections = [...links, ...saved.flatMap((v) => v.parked)]
  function renew(m) {
    ids.set(m.id, uid(p))
    m.id = ids.get(m.id)
  }
  for (const m of [...nodes, ...connections]) renew(m)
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
  for (const s of [...(data.parts || []).flatMap((b) => b.sources), ...saved])
    if (s.to) s.to = ids.get(s.to) || ''
  install(p, mods, ids, share)
  for (const part of data.parts || []) if (part.rule) part.rule = ids.get(part.rule) || part.rule
  remap(connections, ids)
  p.links.push(...links)
  for (const [suffix, fields] of Object.entries(strokes)) restore(p.local, suffix, fields)
  return data
}

function pasteInsert(p, bundle, target) {
  const part = target?.kind === 'lane' ? chain.locate(p, target).part : target
  if (part && chain.stereoOnly(bundle.processor))
    throw Error(bundle.processor.name + ' needs the shared stereo output')

  const { processor } = restoreSelection(p, bundle, part?.pad)
  const neighbours = chainNodes(part?.fx || p.bus).slice()
  for (const node of chainNodes([processor])) {
    node.name = unique(neighbours, node.name)
    neighbours.push(node)
  }
  const fx = target?.fx || p.bus
  fx.push(processor)
  return processor
}

function paste(p, bundle, pad = '', share = false) {
  const { parts } = restoreSelection(p, bundle, pad, share)
  for (const part of parts) {
    part.name = unique(
      p.parts.filter((b) => b.pad === pad),
      part.name
    )
    part.pad = pad
    p.parts.push(part)
  }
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

export {
  forStroke,
  localParts,
  copyParts,
  paste,
  copyPad,
  pastePad,
  nextKey,
  copyInsert,
  pasteInsert
}
