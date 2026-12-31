import { bandEdges, defs, limits } from '../../knf/patch/catalog.js'
import { hann, powerSpectrum, simplify } from './analysis.js'
import { clamp } from './patch.js'

// Estimate the noise under each pitched line. For random noise, bin power
// has an exponential distribution. Its lower quartile gives us an estimate
// of the mean even when a much louder note occupies several adjacent bins.
function texture(power, edges, resolution) {
  return edges.slice(1).map((end, i) => {
    const start = edges[i]
    if (start === end) return 0
    const width = Math.max(Math.ceil(18 * resolution), end - start)
    const first = clamp(Math.round((start + end - width) / 2), 1, power.length - width)
    const bins = power.slice(first, first + width).sort()
    const floor = bins[Math.floor(width / 4)] / -Math.log(0.75)
    let sum = 0
    for (let j = start; j < end; j++) sum += power[j] > 6 * floor ? floor : power[j]
    return sum
  })
}

const sum = (values) => values.reduce((a, b) => a + b, 0)

export function extractField({ samples, rate }, fallback = 'Wavetable') {
  const size = limits.tableSamples
  const stride = Math.max(1, Math.round(rate / 48000))
  const width = Math.min(samples.length, size * stride, Math.round(rate * 0.046))
  if (width < rate * 0.01) throw Error('Choose a longer cut')
  const window = hann(width)
  const edges = bandEdges.map((hz) => clamp(Math.round((hz * size * stride) / rate), 1, size / 2))
  const steps = Math.min(300, Math.ceil((6 * samples.length) / width))
  const frames = []
  let peak = 0,
    total = 0,
    signal = 0
  for (let i = 0; i <= steps; i++) {
    // Shorten the window against either edge. A fast attack can disappear
    // into the taper of a full frame. Never pad a cut with a new edge.
    const at = i / steps
    const centre = Math.round(samples.length * at)
    const room = 2 * Math.min(centre, samples.length - centre)
    const span = Math.min(width, Math.max(Math.round(rate * 0.012), room))
    const start = clamp(centre - Math.floor(span / 2), 0, samples.length - span)
    const weights = span === width ? window : hann(span)
    const power = powerSpectrum(samples.subarray(start), weights, stride, size)
    const bands = texture(power, edges, (size * stride) / span).map((x) => (x * width) / span)
    peak = Math.max(peak, ...bands)
    total = Math.max(total, sum(bands))
    signal = Math.max(signal, (sum(power) * width) / span)
    frames.push({ at, bands })
  }
  if (!(total > signal * 0.0002)) throw Error('No clear noise · try ' + fallback)

  // Smooth random fluctuations in power. One scale for the whole stroke
  // keeps second attacks and rests. Let a fading hit end in silence.
  const gain = Math.min(0.95 / Math.sqrt(peak), 1.35 / Math.sqrt(total))
  const shape = frames.map(({ at, bands }, i) => {
    const before = frames[Math.max(0, i - 1)].bands
    const after = frames[Math.min(steps, i + 1)].bands
    const levels = bands.map((x, j) => gain * Math.sqrt((before[j] + 2 * x + after[j]) / 4))
    if (i === steps && sum(bands) < 0.003 * total) levels.fill(0)
    return { at, bands: levels.map((v) => +v.toFixed(4)) }
  })
  const points = simplify(shape, 'bands', { limit: 12, error: 0.05 })
  const { min, max } = defs.field.time
  const time = clamp((1000 * samples.length) / rate, min, max)
  return { points, time, noise: clamp(total / signal) }
}
