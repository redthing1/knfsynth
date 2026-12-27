// Open up one partial range using ordinary source and part controls. After
// either action the result can be built by hand, copied, changed or undone.
;(function (M) {
  'use strict'
  function subtree(b, m) {
    // Each operator has one audio destination, so an entire input path
    // can move with its carrier. Presentation order need not be topological.
    const keep = new Set([m.id])
    for (let more = true; more; ) {
      more = false
      for (const o of b.sources)
        if (keep.has(o.to) && !keep.has(o.id)) {
          keep.add(o.id)
          more = true
        }
    }
    return b.sources.filter((o) => keep.has(o.id))
  }
  function available(p, b, m) {
    if (!b?.sources.includes(m) || m.to) return {}
    const count = subtree(b, m).length
    return {
      split: m.kind === 'wave' && b.sources.length + count <= 32,
      move: b.sources.length > count && p.parts.length < 64,
      nonlinear: b.fx.filter((o) => o.kind !== 'filter').map((o) => o.name)
    }
  }
  function setBase(p, m, k, value) {
    m[k] = value
    p.links = p.links.filter((l) => l.to !== m.id || l.key !== k)
    for (const scope of Object.values(p.local)) delete scope[M.address(m, k)]
  }
  function split(p, b, m, phaseOrigins = {}) {
    if (!available(p, b, m).split) throw Error('Choose a harmonic carrier with room for its inputs')
    const original = subtree(b, m)
    const copy = M.collect(p, { ...b, sources: original, fx: [] }, true)
    const { sources } = M.paste(p, copy, b.pad, true)
    // Only the sources will be kept. The original downstream path remains
    // the one place where all of their signals can interact.
    p.parts.pop()
    const upper = sources[original.indexOf(m)]
    for (const [i, n] of sources.entries()) {
      phaseOrigins[n.id] = original[i].id
      n.name = M.unique(b.sources, n === upper ? 'High' : n.name)
      if (n !== upper) setBase(p, n, 'level', 0)
    }
    b.sources.splice(b.sources.indexOf(m) + 1, 0, ...sources)
    setBase(p, upper, 'low', 0)
    for (const k of ['top', 'high']) {
      // Move, rather than duplicate, the existing upper-band assignments.
      // Their stable IDs keep per-stroke settings and exposed amounts valid.
      p.links = p.links.filter((l) => l.to !== upper.id || l.key !== k)
      for (const l of p.links) if (l.to === m.id && l.key === k) l.to = upper.id
      for (const v of p.views || [])
        v.fields = v.fields.map((path) => (path === M.address(m, k) ? M.address(upper, k) : path))
      setBase(p, m, k, 0)
    }
    M.clean(p)
    if (p.links.length > M.limits.routes)
      throw Error('Too many assignments to duplicate this source')
    return upper
  }
  function separate(p, b, m) {
    if (!available(p, b, m).move) throw Error('Keep at least one source on the original path')
    const nodes = subtree(b, m)
    const branch = M.paste(p, M.collect(p, { ...b, sources: [] }, true), b.pad, true)
    branch.name = M.unique(
      p.parts.filter((t) => t !== branch && t.pad === b.pad),
      m.name
    )
    b.sources = b.sources.filter((node) => !nodes.includes(node))
    branch.sources = nodes
    p.parts.pop()
    p.parts.splice(p.parts.indexOf(b) + 1, 0, branch)
    if (p.links.length > M.limits.routes)
      throw Error('Too many assignments to duplicate these inserts')
    return branch
  }
  M.branch = { subtree, available, split, separate }
})(KNF.Instruments)
