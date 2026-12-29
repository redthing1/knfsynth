import { math } from '../../host/wasm/module.js'
import { defs } from '../../knf/patch/catalog.js'
import { gridOf } from '../../knf/patch/cycles.js'
import { peakOffset, period, simplify } from './analysis.js'
import { clamp } from './patch.js'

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
  return {
    at: centre,
    rms,
    gain,
    length,
    samples: Array.from(wave, (v) => +((v - dc) * gain).toFixed(6))
  }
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
  shift += peakOffset(l, best, r)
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

export function pitchedCycles({ samples, rate }) {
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
  for (const frame of clear) frame.at = span ? (frame.at - first) / span : 0
  return { frames: clear, time: (1000 * span) / rate, hz: rate / base }
}

export function extractTable(take) {
  const { frames: cycles, time } = pitchedCycles(take)
  const frames = simplify(cycles, 'samples', { limit: 8, error: 0.035, single: true }).map(
    ({ at, samples }) => ({ at, samples })
  )
  const { min, max } = defs.table.time
  const travel = frames.length > 1 ? { clock: 0, time: clamp(time, min, max) } : {}
  return { cycles: gridOf(frames), ...travel }
}
