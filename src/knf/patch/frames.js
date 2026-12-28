export function framesAt(points, t) {
  let right = 0
  while (right < points.length - 1 && t > points[right].at) right++
  const a = points[Math.max(0, right - 1)],
    b = points[right]
  const u = a === b ? 0 : Math.max(0, Math.min(1, (t - a.at) / (b.at - a.at)))
  return [a, b, u]
}

export function nearestFrame(points, t) {
  const [a, b, u] = framesAt(points, t)
  return points.indexOf(u <= 0.5 ? a : b)
}
