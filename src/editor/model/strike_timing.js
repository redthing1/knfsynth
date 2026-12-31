export const tightening = {
  name: 'Tighten',
  unit: '%',
  min: -100,
  max: 100,
  initial: 0,
  home: 0,
  digits: 0
}

// A roll and a bounce use the same curve. The endpoints stay put and a
// drag back by the same amount undoes the bend, even on unequally spaced hits.
export const warp = (t, amount) => t / (t + (1 - t) * 2 ** (-amount / 40))

export function pullTime(from, to) {
  if (to <= 0) return tightening.min
  if (to >= 1) return tightening.max
  return 40 * Math.log2((to * (1 - from)) / (from * (1 - to)))
}

// Work in time order. A stack of partials or a stereo pair is one onset,
// regardless of the order of its lanes or which one carries the accent.
export function strikeTiming(hits) {
  const levels = new Map()
  for (const { at, level } of hits) levels.set(at, Math.max(levels.get(at) || 0, Math.abs(level)))
  if (levels.size < 3) return
  const times = [...levels.keys()].sort((a, b) => a - b)
  const start = times[0]
  const span = times.at(-1) - start
  const points = times.map((at) => ({ at, level: levels.get(at), x: (at - start) / span }))

  function move({ tighten = 0, swing = 0, even = false }) {
    const x = points.map((p, i) => (even ? i / (points.length - 1) : p.x))
    const changes = new Map()
    for (let i = 1; i < x.length - 1; ++i) {
      const t = x[i]
      const gap = swing < 0 ? t - x[i - 1] : x[i + 1] - t
      const next = warp(i % 2 ? t + (gap * swing) / 100 : t, tighten)
      const { at, x: before } = points[i]
      if (Math.abs(next - before) > 4 * Number.EPSILON) changes.set(at, start + span * next)
    }
    return changes
  }
  return { points, start, span, move }
}
