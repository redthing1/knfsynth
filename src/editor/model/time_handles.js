// all positions are in the same part clock, including the end of Hold.
export function timeHandles(settings, zoom, amp) {
  const { wait, a, d, s, r, gate } = settings
  const peak = wait + a
  const end = peak + d
  const points = {}
  function add(key, time, y) {
    if (time >= 0 && time <= zoom) points[key] = [time / zoom, y]
  }
  add('wait', wait, 0.91)
  if (peak <= gate) add('a', peak, 0.09)
  if (end <= gate) add('d', end, 0.91 - s * 0.0082)
  if (s > 0 || end > gate) add('r', gate + r, 0.91)
  if (amp) add('length', gate, 0.105)
  return points
}

export function timeTarget(points, { x, y, w, h }) {
  let best = 14
  let hit
  for (const [key, [u, v]] of Object.entries(points)) {
    const distance = Math.hypot((u - x) * w, (v - y) * h)
    if (distance < best) {
      best = distance
      hit = key
    }
  }
  if (!hit && points.length && Math.abs(points.length[0] - x) * w <= 5) return 'length'
  return hit
}

export function timeChange(settings, key, delta) {
  if (key === 'wait') return settings.wait + delta
  const duration = key === 'length' ? settings.gate - settings.wait : settings[key]
  return (duration + delta) / settings.factor
}
