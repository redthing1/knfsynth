import { motionTargets, fixed, colors } from '../../knf/patch/catalog.js'
import { canHold } from './pattern_lane.js'
import { publishMacro } from './automation.js'
import { emitters, copy, lookup, partOf, motionSource, uid, unique } from './patch.js'

// a movement and its depth source are both dependencies. keep the
// controls in patch order even when a source appears after its target.
function connected(p, roots, reverse, through) {
  // Audio outputs belong to the last control interval. Only dependencies
  // between movements need ordering within the current one.
  const mods = new Map(p.mods.map((m) => [m.id, m]))
  const edges = new Map()
  for (const link of p.links) {
    if (!mods.has(link.to) || (through && !through(link, mods.get(link.to)))) continue
    for (const source of [link.from, link.via]) {
      if (!mods.has(source)) continue
      const from = reverse ? link.to : source
      if (!edges.has(from)) edges.set(from, [])
      edges.get(from).push(reverse ? source : link.to)
    }
  }
  const ids = new Set([...roots].filter((id) => mods.has(id)))
  for (const id of ids) for (const other of edges.get(id) || []) ids.add(other)
  return ids
}

function upstream(p, roots, through) {
  return connected(p, roots, true, through)
}

function blockedSources(p, target) {
  if (motionTargets.includes(target?.kind)) return connected(p, [target.id], false)
  // once notes have been mixed there is no member position.
  return target && !partOf(p, target.id) ? new Set(['stackIndex']) : new Set()
}

function collect(p, roots) {
  const used = upstream(p, roots)
  return {
    mods: p.mods.filter((m) => used.has(m.id)),
    links: p.links.filter((l) => used.has(l.to))
  }
}

// a clipboard may outlive its patch. only local duplicates can keep
// listening to a part or effect outside the selection.
function localInputs(p) {
  const ids = new Map([...p.parts, ...emitters(p, true)].map((m) => [m.id, m.id]))
  for (const m of p.mods) {
    if (canHold(m)) ids.set(m.id, m.id)
    if (m.triggerFrom) ids.set(m.triggerFrom, m.triggerFrom)
  }
  return ids
}

// paste always receives a private copy. remap an entire set once, including
// shared inputs and parked assignments, before a destination is connected.
function install(p, mods, ids, share = false) {
  const first = p.mods.length
  for (const m of mods) {
    if (share && p.mods.some((t) => t.id === m.id)) {
      ids.set(m.id, m.id)
      continue
    }
    ids.set(m.id, uid(p))
    m.id = ids.get(m.id)
    if (m.kind === 'repeat') m.channel = 0
    // Borrowed dependencies don't take over host controls.
    if (m.kind === 'macro') m.host = false
    for (const key of ['listen', 'triggerFrom']) {
      if (!m[key]) continue
      if (ids.has(m[key])) m[key] = ids.get(m[key])
      else delete m[key]
    }
    m.name = unique(p.mods, m.name)
    p.mods.push(m)
  }

  // a held value can point to a control later in the same selection.
  for (const m of p.mods.slice(first)) {
    if (m.kind !== 'repeat') continue
    for (const step of m.grid) {
      if (!step.holds) continue
      const mapped = {}
      for (const [id, value] of Object.entries(step.holds)) {
        if (ids.has(id)) mapped[ids.get(id)] = value
      }
      if (Object.keys(mapped).length) step.holds = mapped
      else delete step.holds
    }
  }
}

// Only built-in controls have the same identity in every sound.
const inputs = new Set(fixed.map((m) => m.id))
const input = (ids, id) => ids.get(id) || (inputs.has(id) ? id : '')

function remap(links, ids) {
  return links.filter((link) => {
    link.from = input(ids, link.from)
    link.via = input(ids, link.via)
    link.to = ids.get(link.to)
    return link.from
  })
}

function copyMovement(p, from, via = '') {
  const data = copy(collect(p, [from, via]))
  const used = new Set([from, via, ...data.links.flatMap((l) => [l.from, l.via])])
  const outputs = emitters(p).filter((m) => used.has(m.id))
  for (const m of data.mods) {
    if (m.triggerFrom) outputs.push(lookup(p, m.triggerFrom))
  }
  if (outputs.length) data.outputs = [...new Set(outputs)]
  const find = (id) => data.mods.find((m) => m.id === id) || motionSource(lookup(p, id)) || null
  return { ...data, source: find(from), via: via ? find(via) : null }
}

function pasteMovement(p, data) {
  const ids = new Map()
  for (const m of data.outputs || []) {
    if (lookup(p, m.id) === m) ids.set(m.id, m.id)
    else if (data.source.id === m.id) throw Error('Choose an output in this sound')
  }
  install(p, copy(data.mods), ids)
  for (const link of remap(copy(data.links), ids)) {
    link.id = uid(p)
    p.links.push(link)
  }
  const source = lookup(p, input(ids, data.source.id))
  publishMacro(p, source)
  return { source, via: input(ids, data.via?.id) }
}

function separate(p, source) {
  const m = copy(source)
  const incoming = p.links.filter((l) => l.to === m.id)
  m.color = colors[p.mods.length % colors.length]
  install(p, [m], localInputs(p))
  publishMacro(p, m)
  for (const link of incoming) p.links.push({ ...copy(link), id: uid(p), to: m.id })
  return m
}

export {
  upstream,
  blockedSources,
  collect,
  localInputs,
  install,
  remap,
  copyMovement,
  pasteMovement,
  separate
}
