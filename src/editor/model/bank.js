// One patch value owns the spectrum and the selection to which its two
// group controls apply. A new source can take over that selection later.
;(function (M) {
  'use strict'
  // a new view starts at the largest drawn peak across the whole gesture.
  // equal peaks keep the lower partial and an empty drawing opens at one.
  function strongest({ points }) {
    let selected = 0,
      peak = 0
    for (const { levels } of points) {
      for (let i = 0; i < levels.length; i++) {
        const level = levels[i]
        if (level > peak || (level === peak && i < selected)) {
          peak = level
          selected = i
        }
      }
    }
    return selected
  }

  function framesAt(points, t) {
    let right = 0
    while (right < points.length - 1 && t > points[right].at) right++
    const a = points[Math.max(0, right - 1)],
      b = points[right]
    const u = a === b ? 0 : M.clamp((t - a.at) / (b.at - a.at))
    return [a, b, u]
  }
  function fieldBands(points, t) {
    const [a, b, u] = framesAt(points, t)
    return a.bands.map((level, i) => level + u * (b.bands[i] - level))
  }

  const repeat = (n, x = 0) => Array(n).fill(x)
  function create(n = 24) {
    const levels = Array.from({ length: n }, (_, i) => 0.5 / (1 + i))
    return {
      offsets: repeat(n),
      group: levels.map((_, i) => +(i >= 4)),
      points: [{ at: 0, levels, phases: repeat(n, -0.25) }]
    }
  }
  function resize(x, n) {
    const { offsets, group } = x
    if (!Number.isInteger(n) || n < 1 || n > M.limits.partials) throw Error('Choose 1–128 partials')
    function size(a, add = 0) {
      if (a.length > n) a.length = n
      if (a.length < n) a.push(...repeat(n - a.length, add))
    }
    size(offsets)
    size(group)
    for (const f of x.points) {
      size(f.levels)
      size(f.phases, -0.25)
    }
  }
  // Between two frames, interpolate real and imaginary oscillator
  // coefficients. Crossing ±180 degrees must follow the short way around.
  function insert(points, i, position) {
    if (points.length === 1) {
      const f = M.copy(points[0])
      points[0].at = 0
      f.at = 1
      points.push(f)
      return
    }
    const at = position ?? (points[i].at + points[i + 1].at) * 0.5
    const size = points[0].levels.length
    const values = M.math.spectrum(points, at, new Float64Array(size * 2))
    const f = { at, levels: [], phases: [] }
    for (let k = 0; k < size; k++) {
      const real = values[2 * k],
        imag = values[2 * k + 1]
      f.levels.push(Math.min(1, Math.hypot(real, imag)))
      f.phases.push(Math.atan2(imag, real) / (2 * Math.PI))
    }
    points.splice(i + 1, 0, f)
  }
  function mask(x, mode, index) {
    const selected = {
      All: () => 1,
      None: () => 0,
      Invert: (i) => 1 - x.group[i],
      Odd: (i) => 1 - (i % 2),
      Even: (i) => i % 2,
      Above: (i) => +(i >= index),
      Below: (i) => +(i <= index),
      One: (i) => +(i === index),
      Multiples: (i) => +((i + 1) % (index + 1) === 0)
    }[mode]
    x.group = x.group.map((_, i) => selected(i))
  }
  const canSplit = (x) => x.group.includes(0) && x.group.includes(1)
  function extract(p, b, m, phases = {}) {
    if (!canSplit(m.partials) || b.sources.length >= M.limits.chain)
      throw Error('Select some of the partials in Shared')
    const q = M.paste(p, M.collect(p, { ...b, sources: [m], fx: [] }, true), b.pad, true)
    p.parts.pop()
    const n = q.sources[0]
    phases[n.id] = m.id
    n.name = M.unique(b.sources, 'Group')
    b.sources.splice(b.sources.indexOf(m) + 1, 0, n)
    function silence(data, included) {
      for (const f of data.points)
        for (let i = 0; i < f.levels.length; i++) if (!!data.group[i] === included) f.levels[i] = 0
    }
    silence(m.partials, true)
    silence(n.partials, false)
    for (const map of Object.values(p.local)) {
      const old = map[M.address(m, 'partials')],
        next = map[M.address(n, 'partials')]
      if (old) silence(old, true)
      if (next) silence(next, false)
    }
    M.clean(p)
    if (p.links.length > M.limits.routes)
      throw Error('Too many assignments to duplicate this source')
    return n
  }
  Object.assign(M, { framesAt, fieldBands })
  const modes = ['Level', 'Phase', 'Tune', 'Group', 'Curves']
  M.bank = { modes, strongest, create, resize, insert, mask, canSplit, extract }
})(KNF.Instruments)
