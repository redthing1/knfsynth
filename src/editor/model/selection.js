import { mapOutputs } from './outlets.js'
import { collect, localInputs, install, remap } from './movements.js'
import { chainNodes, constituents, copy, flattenStroke, modulationNodes, uid } from './patch.js'

function contents({ parts, processor, sources, drivers = [], wires = [], sends = [] }) {
  if (sources) return [...sources, ...modulationNodes(sources), ...wires, ...sends]
  if (processor)
    return [...chainNodes([processor]), ...drivers, ...modulationNodes(drivers), ...wires]
  return parts.flatMap((b) => [b, ...constituents(b)])
}
const variants = (nodes) => nodes.flatMap((m) => Object.values(m.variants || {}))

function internalWires(part, sources) {
  const ids = new Set(sources.map((m) => m.id))
  return (part.wires || []).filter((w) => ids.has(w.from) && ids.has(w.to))
}

function forStroke({ sourcePad, strokeNames, pad, strokes, ...selection }, scope) {
  if (!['shared', 'A', 'B'].includes(scope)) throw Error('Choose a stroke')
  const data = copy({ ...selection, strokes: {} })
  const id = scope === 'shared' ? '' : sourcePad + scope
  flattenStroke([...contents(data), ...data.links], id, strokes[scope])
  return data
}

// take only the movements required by this selection. overlapping paths
// share one copy of their inputs, including assignments parked by an exchange.
function capture(p, selection, pad, scope, fields) {
  const nodes = contents(selection)
  const owned = new Set(nodes.map((m) => m.id))
  if (selection.pad) owned.add(selection.pad.id)
  const includes = (id, key) => owned.has(id) && (!fields || fields.has(key))
  const links = p.links.filter((l) => includes(l.to, l.key))
  // a selected control takes the whole response, including each stroke's depth.
  const routes = new Set(links.map((l) => l.id))
  const saved = variants(nodes)
  const parked = saved.flatMap((v) => v.parked)
  const uses = new Set([...links, ...parked].flatMap((l) => [l.from, l.via]))
  for (const part of selection.parts || []) if (part.rule) uses.add(part.rule)

  const strokes = {}
  if (pad) {
    for (const suffix of ['A', 'B']) {
      const locals = p.local[pad + suffix] || {}
      for (const [field, value] of Object.entries(locals)) {
        const [id, key] = field.split('.')
        if (routes.has(id) || includes(id, key)) (strokes[suffix] ||= {})[field] = value
      }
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

function restoreSelection(p, bundle, pad, share = false) {
  if (!pad && bundle.strokeNames) throw Error('Choose a stroke')
  const data = copy(bundle)
  const { links: inputs, mods, strokes } = data
  const nodes = contents(data)
  // a linked duplicate still points to the original movements. copying
  // their incoming assignments would double their effect.
  const shared = share ? new Set(p.mods.map((m) => m.id)) : null
  const ids = bundle.local || share ? localInputs(p) : new Map()
  if (data.pad) ids.set(data.pad.id, pad)
  const saved = variants(nodes)
  function renew(m) {
    ids.set(m.id, uid(p))
    m.id = ids.get(m.id)
  }
  for (const m of nodes) renew(m)
  install(p, mods, ids, share)
  const links = remap(
    inputs.filter((link) => !shared?.has(link.to)),
    ids
  )
  for (const v of saved) v.parked = remap(v.parked, ids)
  const connections = [...links, ...saved.flatMap((v) => v.parked)]
  for (const m of connections) renew(m)
  // a saved engine shares the active slot's ID. Its assignments have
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
    if (v.followers) v.followers = v.followers.map((id) => ids.get(id)).filter(Boolean)
    const old = v.locals
    v.locals = {}
    for (const [scope, fields] of Object.entries(old)) restore(v.locals, scope.slice(-1), fields)
  }
  for (const model of [...nodes, ...saved]) {
    for (const key of ['driver', 'modTap', 'listen', 'follows', 'triggerFrom']) {
      if (!model[key]) continue
      if (ids.has(model[key])) model[key] = ids.get(model[key])
      else if (!share) delete model[key]
    }
  }
  const sources = data.sources || data.drivers || (data.parts || []).flatMap((b) => b.sources)
  for (const s of [...sources, ...saved]) mapOutputs(s, ids)
  for (const m of nodes) {
    if ((m.kind === 'feed' || m.kind === 'wire') && m.from) m.from = ids.get(m.from)
    if (m.kind === 'wire' && m.to) m.to = ids.get(m.to)
  }
  for (const part of data.parts || []) if (part.rule) part.rule = ids.get(part.rule) || part.rule
  p.links.push(...links)
  for (const [suffix, fields] of Object.entries(strokes)) restore(p.local, suffix, fields)
  return data
}

export { capture, contents, forStroke, internalWires, restoreSelection }
