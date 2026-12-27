;(function (M) {
  'use strict'
  const { defs, labels, synths, effects, fixed } = M
  const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x))
  const defaults = (kind) =>
    Object.fromEntries(Object.entries(defs[kind] || {}).map(([k, d]) => [k, d.initial]))
  function create(kind, id, name, values = {}) {
    let extra = {}
    if (kind === 'wave')
      extra = {
        frames: [0, 1].map((j) =>
          Array.from(
            { length: M.limits.harmonics },
            (_, i) => +((j ? (i % 2 === 0 ? 1 : 0) : 1) / (i + 1)).toFixed(4)
          )
        )
      }
    if (kind === 'bank') extra = { partials: M.bank.create() }
    if (kind === 'take') extra = { asset: { id: M.defaultRecording } }
    if (kind === 'field')
      extra = {
        points: [0, 0.27, 1].map((at, j) => ({
          at,
          bands: Array.from(
            { length: M.bandEdges.length - 1 },
            (_, i) => 0.08 + 0.7 * Math.exp(-((i - [4, 13, 7][j]) ** 2) / 12)
          )
        }))
      }
    if (kind === 'repeat')
      extra = {
        grid: Array.from({ length: M.limits.repeatSteps }, M.repeat.initial)
      }
    if (kind === 'body') extra = { modes: [1, 0.82, 0.63, 0.56, 0.47, 0.39, 0.3, 0.23] }
    if (kind === 'part') extra = { sources: [], fx: [], pad: '' }
    if (synths.includes(kind)) extra.to = ''
    return { id, kind, name: name || labels[kind], ...defaults(kind), ...extra, ...values }
  }
  const constituents = (p) => [...p.sources, ...p.fx, p.amp]
  const modules = (p) => [
    ...p.parts.flatMap((b) => [b, ...constituents(b)]),
    ...p.mods,
    ...p.bus,
    p.echo,
    p.main
  ]
  const all = (p) => [...modules(p), ...p.links, ...p.pads, ...fixed, p.seq, ...p.seq.events]
  const lookup = (p, id) => all(p).find((o) => o.id === id)
  const partOf = (p, id) =>
    p.parts.find((b) => b.id === id || constituents(b).some((m) => m.id === id))
  const paths = (p, src) => p.links.filter((r) => r.from === src || r.via === src)
  const incoming = (p, to, k) => p.links.filter((l) => l.to === to && (!k || l.key === k))
  const targetTypes = new Set([...synths, ...effects, 'amp', 'echo', 'main'])
  const destinations = (p) => [...p.parts.flatMap(constituents), ...p.bus, p.echo, p.main]
  const bipolar = (m) => m?.kind === 'lfo' || m?.id === 'random'
  const address = (obj, key) => obj.id + '.' + key
  const read = (p, obj, key, scope) =>
    scope && p.local[scope]?.[address(obj, key)] != null
      ? p.local[scope][address(obj, key)]
      : obj[key]
  function spec(p, m, k) {
    if (m.kind === 'route' && k === 'scale' && bipolar(lookup(p, m.from))) return M.routeScale
    if (m.kind === 'route' && k === 'amount') {
      const t = defs[lookup(p, m.to)?.kind]?.[m.key]
      if (!t?.span) throw new Error('Missing destination')
      return M.routeDepth(t)
    }
    const d = defs[m.kind]?.[k]
    if (!d) return
    return m.kind === 'macro' && k === 'value' ? { ...d, name: m.name } : d
  }
  function title(p, m, k) {
    const b = partOf(p, m.id),
      cap = spec(p, m, k)?.name
    return [b && m !== b ? b.name : '', m.kind === 'macro' && cap ? '' : m.name, cap]
      .filter(Boolean)
      .join(' · ')
  }
  const copy = (o) => JSON.parse(JSON.stringify(o))
  function unique(names, name) {
    if (!names.some((t) => t.name === name)) return name
    let i = 2
    const first = name.replace(/ \d+$/, '')
    while (names.some((t) => t.name === first + ' ' + i)) i++
    return first + ' ' + i
  }
  function build(name, device = 'Voice') {
    return {
      version: 1,
      name,
      device,
      serial: 0,
      parts: [],
      pads: [],
      mods: [],
      links: [],
      local: {},
      echo: create('echo', 'echo', 'Echo'),
      main: create('main', 'main', 'Output'),
      bus: [],
      seq: create('transport', 'loop', 'Loop', { events: [], steps: 16 })
    }
  }
  Object.assign(M, {
    clamp,
    create,
    defaults,
    all,
    modules,
    constituents,
    lookup,
    partOf,
    paths,
    incoming,
    targetTypes,
    destinations,
    bipolar,
    address,
    read,
    spec,
    title,
    copy,
    unique,
    build
  })
})(KNF.Instruments)
