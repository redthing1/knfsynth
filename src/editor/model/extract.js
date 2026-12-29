import { math } from '../../host/wasm/module.js'
import { defs } from '../../knf/patch/catalog.js'
import { gridOf } from '../../knf/patch/cycles.js'
import { clamp } from './patch.js'

function offset(a, centre, b) {
  const bend = 2 * centre - a - b
  return bend > 0 ? clamp((b - a) / (2 * bend), -0.5, 0.5) : 0
}

// McLeod's normalised square difference. Search a lower-rate copy for
// strong repeats, then refine the winning delay against the actual samples.
function period(samples, rate, at) {
  const stride = Math.max(1, Math.round(rate / 12000))
  const n = Math.floor(Math.min(samples.length, rate * 0.085) / stride)
  const first = clamp(at - Math.floor((n * stride) / 2), 0, samples.length - n * stride)
  const input = samples.subarray(first, first + n * stride)
  const low = new Float32Array(n)
  let mean = 0
  for (let i = 0; i < input.length; i++) {
    low[Math.floor(i / stride)] += input[i] / stride
    mean += input[i]
  }
  mean /= input.length
  function match(a, delay, step = 1) {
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
  // Each positive lobe contributes one candidate. Ignore the peak at zero.
  let best = 0,
    high = 1,
    index = 0
  const peaks = []
  function addPeak() {
    if (!index) return
    const a = match(low, index - 1),
      b = match(low, index + 1)
    const top = high + (b - a) * offset(a, high, b) * 0.25
    peaks.push({ top, index })
    best = Math.max(best, top)
  }
  const last = Math.min(n / 2, rate / (stride * 25))
  for (let i = 1; i <= last; i++) {
    const v = match(low, i)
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
  const upper = Math.min(Math.floor((input.length - 3) / 2), centre + stride)
  for (let i = lower; i <= upper; i++) {
    const v = match(input, i, stride)
    if (v > best) {
      best = v
      lag = i
    }
  }
  if (best < 0.6) return
  const a = match(input, lag - 1, stride),
    b = match(input, lag + 1, stride)
  return lag + offset(a, best, b)
}

// Overlap the two periods on either side of the centre. Both ends
// land on the same part of the original wave, even on a moving pitch.
function cycle(input, at, length) {
  const n = Math.round(length)
  const cut = new Float32Array(n)
  const centre = clamp(at, Math.ceil(length), input.length - Math.ceil(length) - 1)
  function sample(t) {
    const i = Math.floor(t)
    return input[i] + (t - i) * (input[i + 1] - input[i])
  }
  for (let i = 0; i < n; i++) {
    const t = i / n
    const x = centre + length * t
    const mix = (1 - Math.cos(Math.PI * t)) / 2
    cut[i] = (1 - mix) * sample(x) + mix * sample(x - length)
  }
  const wave = math.period(cut)
  const dc = wave.reduce((sum, v) => sum + v, 0) / wave.length
  let power = 0,
    peak = 0
  for (const v of wave) {
    power += (v - dc) ** 2
    peak = Math.max(peak, Math.abs(v - dc))
  }
  if (!(power > 1e-9)) return
  const rms = Math.sqrt(power / wave.length)
  const gain = Math.min(0.96 / peak, 0.4 / rms)
  return { at: centre, rms, samples: Array.from(wave, (v) => +((v - dc) * gain).toFixed(6)) }
}

// Rotate the whole cycle to agree with its neighbour. Relative harmonic
// phases survive, and an in-between position won't cancel two copies.
function align(a, b) {
  const n = a.length
  let best = -Infinity,
    shift = 0
  const scores = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let score = 0
    for (let j = 0; j < n; j++) score += a[j] * b[(j + i) % n]
    scores[i] = score
    if (score > best) {
      best = score
      shift = i
    }
  }
  // Carry fractional shifts, too. Rounding on every frame would make
  // a held sine look like a slow change of timbre.
  const l = scores[(shift + n - 1) % n],
    r = scores[(shift + 1) % n]
  shift += offset(l, best, r)
  const bins = math.cycleSpectrum(b).slice()
  for (let h = 1; h < n / 2; h++) {
    const phase = (2 * Math.PI * h * shift) / n
    const c = Math.cos(phase),
      s = Math.sin(phase)
    const re = bins[2 * h],
      im = bins[2 * h + 1]
    bins[2 * h] = c * re - s * im
    bins[2 * h + 1] = s * re + c * im
  }
  return Array.from(math.cycleFromSpectrum(bins), (v) => +v.toFixed(6))
}

function distance(x, a, b) {
  const t = b ? (x.at - a.at) / (b.at - a.at) : 0
  let energy = 0
  for (let i = 0; i < x.samples.length; i++) {
    const y = b ? (1 - t) * a.samples[i] + t * b.samples[i] : a.samples[i]
    energy += (x.samples[i] - y) ** 2
  }
  return energy / x.samples.length
}

// Keep the fewest useful handles. Each new frame fills the largest
// audible gap in the same linear crossfade the oscillator will play.
function simplify(points) {
  const first = points[0]
  const tolerance = 0.035 ** 2
  if (points.every((p) => distance(p, first) < tolerance)) return [first]
  const kept = [0, points.length - 1]
  while (kept.length < 8) {
    let worst = tolerance,
      index,
      slot
    for (let j = 1; j < kept.length; j++) {
      for (let i = kept[j - 1] + 1; i < kept[j]; i++) {
        const error = distance(points[i], points[kept[j - 1]], points[kept[j]])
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

export function extractTable({ samples, rate }) {
  const periods = []
  const count = clamp(Math.ceil(samples.length / (0.025 * rate)), 1, 40)
  for (let i = 0; i < count; i++) {
    const at = Math.floor(((i + 0.5) * samples.length) / count)
    const lag = period(samples, rate, at)
    if (lag) periods.push({ at, lag })
  }
  // On one sustained pitch the second or third harmonic may briefly
  // eclipse the fundamental. Read the full period through those peaks.
  const sorted = periods.map((p) => p.lag).sort((a, b) => a - b)
  const base = sorted[Math.floor(sorted.length / 2)]
  const steady = sorted.filter((t) => Math.abs(t / base - 1) < 0.06).length > sorted.length / 2
  const points = []
  for (let { at, lag } of periods) {
    if (steady) {
      const factor = Math.round(base / lag)
      if (factor > 1 && Math.abs((lag * factor) / base - 1) < 0.06) lag *= factor
    }
    if (samples.length < 2 * Math.ceil(lag) + 1) continue
    const frame = cycle(samples, at, lag)
    if (frame && (!points.length || frame.at > points.at(-1).at)) points.push(frame)
  }
  if (!points.length) throw Error('No steady pitch · try Grains')
  const floor = Math.max(...points.map((p) => p.rms)) * 0.04
  const clear = points.filter((p) => p.rms >= floor)
  for (let i = 1; i < clear.length; i++)
    clear[i].samples = align(clear[i - 1].samples, clear[i].samples)
  const first = clear[0].at
  const span = clear.at(-1).at - first
  const frames = simplify(clear).map(({ at, samples }) => ({
    at: span ? (at - first) / span : 0,
    samples
  }))
  const { min, max } = defs.table.time
  const travel = frames.length > 1 ? { clock: 0, time: clamp((1000 * span) / rate, min, max) } : {}
  return { cycles: gridOf(frames), ...travel }
}
