import { motionTargets, colors } from '../../knf/patch/catalog.js'
import { copy, lookup, uid, unique } from './patch.js'

// a movement and its depth source are both dependencies. keep the
// controls in patch order even when a source appears after its target.
function connected(links, roots, reverse) {
  const edges = new Map()
  for (const link of links) {
    for (const source of [link.from, link.via]) {
      if (!source) continue
      const from = reverse ? link.to : source
      if (!edges.has(from)) edges.set(from, [])
      edges.get(from).push(reverse ? source : link.to)
    }
  }
  const ids = new Set(roots)
  for (const id of ids) for (const other of edges.get(id) || []) ids.add(other)
  return ids
}

function upstream(p, roots) {
  return connected(p.links, roots, true)
}

function blockedSources(p, target) {
  if (!motionTargets.includes(target?.kind)) return new Set()
  return connected(p.links, [target.id], false)
}

function collect(p, roots) {
  const used = upstream(p, roots)
  return {
    mods: p.mods.filter((m) => used.has(m.id)),
    links: p.links.filter((l) => used.has(l.to))
  }
}

// a clipboard may outlive its patch. only local duplicates can keep
// listening to a part outside the selection.
function localInputs(p) {
  return new Map(p.parts.map((b) => [b.id, b.id]))
}

// paste always receives a private copy. remap an entire set once, including
// shared inputs and parked assignments, before a destination is connected.
function install(p, mods, ids, share = false) {
  for (const m of mods) {
    if (share && p.mods.some((t) => t.id === m.id)) continue
    ids.set(m.id, uid(p))
    m.id = ids.get(m.id)
    if (m.kind === 'repeat') m.channel = 0
    if (m.listen) {
      if (ids.has(m.listen)) m.listen = ids.get(m.listen)
      else delete m.listen
    }
    m.name = unique(p.mods, m.name)
    p.mods.push(m)
  }
}

function remap(links, ids) {
  for (const link of links) {
    link.from = ids.get(link.from) || link.from
    link.via = ids.get(link.via) || link.via
    link.to = ids.get(link.to)
  }
}

function copyMovement(p, from, via = '') {
  const data = copy(collect(p, [from, via]))
  const find = (id) => data.mods.find((m) => m.id === id) || lookup(p, id) || null
  return { ...data, source: find(from), via: via ? find(via) : null }
}

function pasteMovement(p, data) {
  const ids = new Map()
  install(p, copy(data.mods), ids)
  const links = copy(data.links)
  remap(links, ids)
  for (const link of links) {
    link.id = uid(p)
    p.links.push(link)
  }
  const id = (m) => ids.get(m.id) || m.id
  return { source: lookup(p, id(data.source)), via: data.via ? id(data.via) : '' }
}

function separate(p, source) {
  const m = copy(source)
  const incoming = p.links.filter((l) => l.to === m.id)
  m.color = colors[p.mods.length % colors.length]
  install(p, [m], localInputs(p))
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
