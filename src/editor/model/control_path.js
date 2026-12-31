import { defs, isImpactSource, modulators, readsHits } from '../../knf/patch/catalog.js'
import { requires } from './assignment.js'
import { address, incoming, soleTarget, targetTypes } from './patch.js'

export function hitTiming(hand) {
  return hand.kind === 'contact' ? (hand.clock ? 'seek' : 'stretch') : 'rate'
}

// Follow the selected connection up to its player and down to a control.
// Stop at a fork. Other assignments to the final control are independent.
export function controlPath(s, link) {
  const get = (id) => s.byId.get(id)
  const fields = new Set()
  const links = new Set()
  const seen = new Set()
  let source
  function add(m, key) {
    if (!m || m.kind === 'route' || !defs[m.kind]?.[key]) return
    source ??= m
    fields.add(address(m, key))
  }
  function input(id) {
    const m = get(id)
    if (!m || seen.has(id)) return
    seen.add(id)
    if (!modulators.includes(m.kind)) {
      if (targetTypes.has(m.kind)) add(m, 'on')
      return
    }
    const hand = get(m.triggerFrom)
    const hits = readsHits(m) && isImpactSource(hand)
    if (hits) {
      add(hand, hitTiming(hand))
      add(m, 'first')
    }
    incoming(s.p, id)
      .filter((l) => !requires(s, m, l.key))
      .forEach(visit)
    add(m, m.kind === 'macro' ? 'value' : 'on')
  }
  function visit(l) {
    if (links.has(l.id)) return
    links.add(l.id)
    input(l.from)
    if (l.via) input(l.via)
    add(get(l.to), l.key)
  }
  let target
  for (;;) {
    visit(link)
    target = get(link.to)
    if (!target) return
    const next =
      target.kind === 'route'
        ? target
        : modulators.includes(target.kind) && soleTarget(s.p, target.id)
    if (!next || links.has(next.id)) break
    link = next
  }
  if (!source || !targetTypes.has(target.kind)) return
  return {
    title: defs[target.kind][link.key].name,
    paths: [...fields],
    source,
    target,
    links
  }
}

// Neighbours in the editor can be on different branches. Show a join only
// when the two panels actually meet, including the two factors of a depth.
export function controlJoins(s, path, ids) {
  const links = [...path.links].map((id) => s.byId.get(id))
  return ids.slice(1).map((id, i) => {
    const prev = ids[i]
    const m = s.byId.get(id)
    if (readsHits(m) && m.triggerFrom === prev) return '→'
    for (const l of links) {
      if (l.from === prev && l.via === id) return '×'
      if ((l.from === prev || l.via === prev) && s.panelId(l.to) === id) return '→'
    }
    return ''
  })
}
