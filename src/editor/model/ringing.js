import { math } from '../../host/wasm/module.js'
import { defs, limits } from '../../knf/patch/catalog.js'
import { hann, powerSpectrum, peakOffset } from './analysis.js'
import { modeShape } from './resonator.js'
import { clamp } from './patch.js'

const cleanCoherence = 0.998
const tau = 2 * Math.PI
const size = limits.tableSamples
const fullBand = (rate) => Math.max(1, Math.round(rate / 50000))

const sub = ([x, y], [u, v]) => [x - u, y - v]
const mul = ([x, y], [u, v]) => [x * u - y * v, x * v + y * u]
const energy = ([x, y]) => x * x + y * y
const div = (a, b) => mul(a, [b[0] / energy(b), -b[1] / energy(b)])

function project(xs, ys) {
  let x = 0,
    y = 0,
    power = 0
  for (let i = 0; i < xs.length; i++) {
    const [a, b] = xs[i],
      [u, v] = ys[i]
    x += a * u + b * v
    y += a * v - b * u
    power += a * a + b * b
  }
  return [x / power, y / power]
}

// Neighbouring modes can beat inside one spectral peak. Fit the recurrence
// z[n+2] = a*z[n+1] + b*z[n] to the complex readings. Its roots are the two
// rotations. Null each in turn to measure the other independently.
function split(series) {
  const x = series.slice(0, -2),
    y = series.slice(1, -1),
    z = series.slice(2)
  const projection = project(x, y)
  const residual = y.map((v, i) => sub(v, mul(projection, x[i])))
  const a = project(residual, z)
  const negativeB = sub(mul(a, projection), project(x, z))
  const mid = a.map((v) => v / 2)
  const [re, im] = sub(mul(mid, mid), negativeB)
  const radius = Math.hypot(re, im)
  if (!(radius > 1e-10)) return []
  const delta = [Math.sqrt((radius + re) / 2), (im < 0 ? -1 : 1) * Math.sqrt((radius - re) / 2)]
  const left = sub(mid, delta),
    right = sub(a, left)
  const isolate = (pole, other) =>
    series.slice(1).map((v, i) => div(sub(v, mul(other, series[i])), sub(pole, other)))
  return [isolate(left, right), isolate(right, left)]
}

// A pair must beat while both tones are audible. Stop counting after
// the faster tone falls by 20 dB, even if the room keeps ringing.
function beating([a, b], seconds) {
  const together = Math.min(seconds, Math.min(a.decay, b.decay) / 3000)
  return Math.abs(a.hz - b.hz) * together > 0.7
}

function track(input, rate, window, bin, confidence) {
  const width = window.length
  const step = width / 4
  const phase = (tau * bin) / width
  const real = window.map((w, i) => w * Math.cos(i * phase))
  const imag = window.map((w, i) => -w * Math.sin(i * phase))
  const series = []
  for (let start = 0; start + width <= input.length && start < rate * 0.48; start += step) {
    let u = 0,
      v = 0
    for (let i = 0; i < width; ++i) {
      u += input[start + i] * real[i]
      v += input[start + i] * imag[i]
    }
    series.push([u, v])
    if (
      series.length >= 2 &&
      energy(series.at(-1)) < energy(series[0]) * 0.0001 &&
      energy(series.at(-2)) < energy(series[0]) * 0.0001
    )
      break
  }
  const single = measure(series, rate, window, bin, confidence)
  if (series.length >= 8 && (!single || single.coherence < 0.9996)) {
    const pair = split(series).map((path) => measure(path, rate, window, bin, cleanCoherence, true))
    if (
      pair.length === 2 &&
      pair.every((m) => m && m.coherence > (single?.coherence ?? 0)) &&
      beating(pair, (series.length * step) / rate)
    )
      return pair
  }
  return single ? [single] : []
}

// A freely ringing mode rotates by the same angle and loses the same fraction
// of its amplitude on each hop. Measure those on the original audio so aliases
// from the coarse search are rejected.
function measure(series, rate, window, bin, confidence, paired = false) {
  const width = window.length,
    step = width / 4
  const peak = energy(series[0])
  let a = 0,
    b = 0,
    dot = 0,
    cross = 0,
    count = 0
  for (let i = 1; i < series.length; i++) {
    const [x, y] = series[i - 1],
      [u, v] = series[i]
    const power = energy(series[i]),
      prior = energy(series[i - 1])
    if (power < peak * 0.001 || power > prior * 1.5) break
    a += prior
    b += power
    dot += x * u + y * v
    cross += x * v - y * u
    count++
  }
  const coherence = (dot * dot + cross * cross) / (a * b)
  if (count < 4 || !(a > b && coherence > confidence)) return
  const slip = Math.atan2(cross, dot) / tau - bin / 4
  const offset = (slip - Math.round(slip)) * 4
  if (Math.abs(offset) > (paired ? 1.35 : 0.68)) return
  const hz = ((bin + offset) * rate) / width
  const loss = 0.5 * Math.log(a / b)
  // A noisy attack can resemble a very slow decay. Require the measured
  // loss to stand out from the variation between consecutive hops.
  if (loss * loss * (count - 1) < 1 - coherence) return
  const decay = (1000 * Math.log(1000) * step) / (rate * loss)
  if (decay < 60 || decay > defs.body.decay.max * limits.modeLengthen) return
  // Undo the window's attenuation of a fading, off-bin sinusoid.
  let re = 0,
    im = 0
  for (let i = 0; i < width; i++) {
    const t = i / width
    const w = window[i] * Math.exp(-4 * loss * t)
    re += w * Math.cos(tau * offset * t)
    im += w * Math.sin(tau * offset * t)
  }
  const level = Math.sqrt(peak) / Math.hypot(re, im)
  return { hz, level, decay, coherence }
}

function search(samples, rate, width, direct = false) {
  // Locate peaks using as much of the cut as fits, then track their phase
  // in shorter windows. A bin is only a fraction of a cycle in each one.
  const available = Math.min(fullBand(rate), Math.floor(samples.length / size))
  const stride = Math.max(Math.ceil(width / size), available)
  const span = stride * size
  const cycles = width / span
  const window = hann(width)
  const power = powerSpectrum(
    samples,
    span === width ? window : hann(Math.min(span, samples.length)),
    stride,
    size
  )
  const peak = Math.max(...power)
  const total = power.reduce((a, b) => a + b, 0)
  const prominent = total * 0.016
  if (peak < prominent) return []
  const floor = peak * 0.0001
  const log = (i) => Math.log(Math.max(floor, power[i]))
  const peaks = []
  for (let i = Math.ceil(2 / cycles); i < power.length - 1; i++)
    if (power[i] > floor && power[i] > power[i - 1] && power[i] >= power[i + 1]) peaks.push(i)
  peaks.sort((a, b) => power[b] - power[a])

  const groups = []
  for (const i of peaks.slice(0, 3 * limits.modes)) {
    // Keep quiet overtones only when a strong peak also rings.
    if (power[i] < prominent && (direct || !groups.length)) break
    const bin = (i + peakOffset(log(i - 1), log(i), log(i + 1))) * cycles
    const confidence = direct ? Math.max(0.96, 1 - (0.25 * power[i]) / total) : cleanCoherence
    const group = track(samples, rate, window, bin, confidence)
    if (group.length) groups.push(group)
  }
  return groups
}

// Reflections break a smooth decay. Allow more phase scatter on strong
// peaks, but insist on the same pitch and a similar decay one hop later
// through a different window.
function directSound(audio, rate) {
  const width = (ms) => 4 * Math.round((rate * ms) / 4000)
  const hop = width(24) / 4
  const span = hop + 2 * width(32)
  if (audio.length < span) return []
  // The first ring must still be within 30 dB at the end of both readings.
  const minimum = (2000 * span) / rate
  const first = search(audio, rate, width(24), true)
    .flat()
    .filter((m) => m.decay >= minimum)
  if (!first.length) return []
  const later = search(audio.subarray(hop), rate, width(32), true).flat()
  const matches = (m, n) =>
    Math.abs(n.hz - m.hz) < 2 && Math.abs(Math.log(n.decay / m.decay)) < Math.log(1.5)
  return first.filter((m) => later.some((n) => matches(m, n))).map((m) => [m])
}

function ringing({ samples, rate }) {
  let peak = 0
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]))
  const start = samples.findIndex((x) => Math.abs(x) >= peak * 0.15)
  // Trailing silence shouldn't turn a short strike back into a long take.
  const end = samples.findLastIndex((x) => Math.abs(x) >= peak * 0.003)
  const audio = samples.subarray(start + Math.round(rate * 0.003), end + 1)
  const found = []
  // A single mode needs four quarter-window hops, a pair needs more.
  // Let the attack settle before the last pass, then refer all levels
  // back to the same instant so the late pass doesn't favour long tails.
  const groups = []
  const fit = (n) => 4 * Math.floor(audio.length / (4 * n))
  const width = Math.min(fit(2), size * Math.max(1, Math.round(rate / 19000)))
  const short = Math.min(fit(4), size * fullBand(rate))
  function scan(width, skip = 0) {
    if (width < rate * 0.006) return
    for (const group of search(audio.subarray(skip), rate, width)) {
      for (const m of group) m.level *= 1000 ** ((skip * 1000) / (rate * m.decay))
      groups.push(group)
    }
  }
  scan(width)
  if (fit(3) < width) scan(fit(3))
  scan(short, Math.min(audio.length - 2 * short, Math.round(rate * 0.022)))
  if (!groups.length) groups.push(...directSound(audio, rate))
  const score = (group) => Math.min(...group.map((m) => m.coherence))
  for (const group of groups.sort((a, b) => score(b) - score(a))) {
    if (!group.some((m) => found.some((r) => Math.abs(m.hz - r.hz) < 4))) found.push(...group)
  }
  found.sort((a, b) => b.level - a.level)
  if (!found.length) throw Error('No clear ringing · try Grains')
  return found.filter((m) => m.level > 0.035 * found[0].level).slice(0, limits.modes)
}

// Leave holes in the drawing where a mode is missing. Prefer a geometry
// whose unedited pitch already matches the lowest ring. Move it only if
// necessary to keep every measured mode within the tuning handles.
function layout(peaks, root) {
  const pitch = peaks[0].hz * 2 ** ((60 - root) / 12)
  const cents = (ratio) => 1200 * Math.log2(ratio)
  const range = limits.modeCents
  let best
  for (const mode of defs.body.mode.options.keys()) {
    const rows = math.resonances({ mode, modes: modeShape() })
    function fit(indices, offsets, low, high) {
      const count = indices.length
      if (count === peaks.length) {
        const shift = clamp(0, low, high)
        const cost = offsets.reduce((s, x) => s + (x - shift) ** 2, count * shift ** 2)
        if (!best || cost < best.cost)
          best = {
            mode,
            cost,
            indices,
            offsets: offsets.map((x) => x - shift),
            tune: pitch * 2 ** (shift / 1200)
          }
        return
      }
      const first = count ? indices.at(-1) + 1 : 0
      const last = count ? rows.length - peaks.length + count : 0
      for (let i = first; i <= last; ++i) {
        const delta = cents(
          (peaks[count].hz / peaks[0].hz) * (rows[0].frequency / rows[i].frequency)
        )
        const lo = Math.max(low, delta - range),
          hi = Math.min(high, delta + range)
        if (lo <= hi) fit([...indices, i], [...offsets, delta], lo, hi)
      }
    }
    fit([], [], cents(defs.body.tune.min / pitch), cents(defs.body.tune.max / pitch))
  }
  return best
}

export function extractBody(take, root = 60) {
  const peaks = ringing(take)
  // A distant, quiet overtone mustn't throw out the whole hit.
  while (peaks.length) {
    const sorted = [...peaks].sort((a, b) => a.hz - b.hz)
    const match = layout(sorted, root)
    if (!match) {
      peaks.pop()
      continue
    }
    const { mode, indices, offsets, tune } = match
    const decay = Math.min(defs.body.decay.max, Math.max(...peaks.map((m) => m.decay)))
    const modes = modeShape(Array(limits.modes).fill(0))
    // Compensate the strike position using the resonator's own response.
    const probe = { mode, modes: modeShape(Array(limits.modes).fill(1)) }
    let gain = 0,
      position,
      rows
    for (let strike = 10; strike <= 50; strike += 5) {
      probe.position = strike
      const response = math.resonances(probe)
      const scale = Math.min(...indices.map((i, k) => response[i].level / sorted[k].level))
      if (scale > gain) {
        gain = scale
        position = strike
        rows = response
      }
    }
    indices.forEach((i, k) => {
      modes.levels[i] = clamp((sorted[k].level * gain) / rows[i].level)
      modes.cents[i] = clamp(offsets[k], -limits.modeCents, limits.modeCents)
      modes.lengths[i] = clamp(sorted[k].decay / decay, 1 / limits.modeShorten, limits.modeLengthen)
    })
    return {
      mode,
      modes,
      position,
      tune: clamp(tune, defs.body.tune.min, defs.body.tune.max),
      decay,
      damp: 0,
      mix: 100
    }
  }
  throw Error('Rings out of pitch range')
}
