import { math } from '../../host/wasm/module.js'

export function hann(width) {
  return Float64Array.from(
    { length: width },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / width)
  )
}

// Stride trades bandwidth for a finer frequency grid on the same FFT.
export function powerSpectrum(samples, window, stride, size) {
  const cut = new Float32Array(size)
  for (let i = 0; i < window.length; i++)
    cut[Math.floor(i / stride)] += (window[i] * samples[i]) / stride
  const spectrum = math.cycleSpectrum(cut)
  return Float64Array.from(
    { length: size / 2 },
    (_, i) => spectrum[2 * i] ** 2 + spectrum[2 * i + 1] ** 2
  )
}

function distance(key, x, a, b) {
  const t = b ? (x.at - a.at) / (b.at - a.at) : 0
  if (typeof x[key] === 'number') {
    const y = b ? (1 - t) * a[key] + t * b[key] : a[key]
    return (x[key] - y) ** 2
  }
  let energy = 0
  for (let i = 0; i < x[key].length; i++) {
    const y = b ? (1 - t) * a[key][i] + t * b[key][i] : a[key][i]
    energy += (x[key][i] - y) ** 2
  }
  return energy / x[key].length
}

// Keep the fewest useful handles. Each new frame fills the largest
// audible gap in the same linear crossfade the source will play.
export function simplify(points, key, { limit, error: rms, single = false }) {
  const tolerance = rms ** 2
  if (single && points.every((p) => distance(key, p, points[0]) < tolerance)) return [points[0]]
  const kept = [0, points.length - 1]
  while (kept.length < limit) {
    let worst = tolerance,
      index,
      slot
    for (let j = 1; j < kept.length; j++) {
      for (let i = kept[j - 1] + 1; i < kept[j]; i++) {
        const error = distance(key, points[i], points[kept[j - 1]], points[kept[j]])
        if (error > worst) {
          worst = error
          index = i
          slot = j
        }
      }
    }
    if (!index) break
    kept.splice(slot, 0, index)
  }
  return kept.map((i) => points[i])
}
