import { math } from '../../host/wasm/module.js'
import { clamp } from './patch.js'

export function strongestSpan(samples, width) {
  let energy = 0,
    moment = 0,
    best = 0,
    end = 0,
    centre = 0
  for (let i = 0; i < samples.length; i++) {
    const next = samples[i] ** 2
    const prior = i < width ? 0 : samples[i - width] ** 2
    energy += next - prior
    moment += next * i - prior * (i - width)
    if (energy > best) {
      best = energy
      end = i + 1
      centre = moment / energy
    }
  }
  return { start: Math.max(0, end - width), end, centre }
}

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

export function similarity(a, delay, mean = 0, step = 1) {
  let cross = 0,
    power = 0
  for (let i = 0; i < a.length - delay; i += step) {
    const x = a[i] - mean
    const y = a[i + delay] - mean
    cross += x * y
    power += x * x + y * y
  }
  return power ? (2 * cross) / power : 0
}

export function peakOffset(a, centre, b) {
  const bend = 2 * centre - a - b
  return bend > 0 ? clamp((b - a) / (2 * bend), -0.5, 0.5) : 0
}

// McLeod's normalised square difference. Search a lower-rate copy for
// strong repeats, then refine the winning delay against the actual samples.
export function period(samples, rate, at, span, periods = 2) {
  // The extra windows in a pitch track only need to resolve low notes.
  // Keep the search size bounded. A single cycle read uses full resolution.
  const resolution = span ? Math.min(12000, 240 / span) : 12000
  const stride = Math.max(1, Math.round(rate / resolution))
  const n = Math.floor(Math.min(samples.length, rate * (span ?? 0.085)) / stride)
  const first = clamp(at - Math.floor((n * stride) / 2), 0, samples.length - n * stride)
  const input = samples.subarray(first, first + n * stride)
  const low = new Float32Array(n)
  let mean = 0
  for (let i = 0; i < input.length; i++) {
    low[Math.floor(i / stride)] += input[i] / stride
    mean += input[i]
  }
  mean /= input.length
  // Each positive lobe contributes one candidate. Ignore the peak at zero.
  let best = 0,
    high = 1,
    index = 0
  const peaks = []
  function addPeak() {
    if (!index) return
    const a = similarity(low, index - 1, mean),
      b = similarity(low, index + 1, mean)
    const top = high + (b - a) * peakOffset(a, high, b) * 0.25
    peaks.push({ top, index })
    best = Math.max(best, top)
  }
  const last = Math.min(n / periods, rate / (stride * 25))
  for (let i = 1; i <= last; i++) {
    const v = similarity(low, i, mean)
    if (v <= 0) {
      addPeak()
      high = index = 0
    } else if (v > high) {
      high = v
      index = i
    }
  }
  addPeak()
  const peak = peaks.find((p) => p.top >= Math.max(0.68, 0.88 * best))
  if (!peak) return
  const centre = peak.index * stride
  let lag = 0
  best = 0
  const lower = Math.max(3, Math.floor(rate / 2300), centre - stride)
  const upper = Math.min(Math.floor((input.length - 3) / periods), centre + stride)
  for (let i = lower; i <= upper; i++) {
    const v = similarity(input, i, mean, stride)
    if (v > best) {
      best = v
      lag = i
    }
  }
  if (best < 0.6) return
  const a = similarity(input, lag - 1, mean, stride),
    b = similarity(input, lag + 1, mean, stride)
  return lag + peakOffset(a, best, b)
}
