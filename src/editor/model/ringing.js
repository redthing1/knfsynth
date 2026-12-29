import { math } from '../../host/wasm/module.js'
import { defs, limits } from '../../knf/patch/catalog.js'
import { modeShape } from './resonator.js'
import { clamp } from './patch.js'

const tau = 2 * Math.PI
const size = limits.tableSamples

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

function track(input, rate, window, bin) {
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
  const mode = (path) => measure(path, rate, window, bin)
  const single = mode(series)
  if (series.length >= 8 && (!single || single.coherence < 0.9996)) {
    const pair = split(series).map(mode)
    if (
      pair.length === 2 &&
      pair.every((m) => m && m.coherence > Math.max(0.992, single?.coherence ?? 0)) &&
      Math.abs(pair[0].hz - pair[1].hz) * series.length * step > 0.7 * rate
    )
      return pair
  }
  return single ? [single] : []
}

// A freely ringing mode rotates by the same angle and loses the same fraction
// of its amplitude on each hop. Measure those on the original audio so aliases
// from the coarse search are rejected.
function measure(series, rate, window, bin) {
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
  if (count < 4 || !(a > b && coherence > 0.986)) return
  const slip = Math.atan2(cross, dot) / tau - bin / 4
  const offset = (slip - Math.round(slip)) * 4
  if (Math.abs(offset) > 0.68) return
  const hz = ((bin + offset) * rate) / width
  const loss = 0.5 * Math.log(a / b)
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

function search(samples, rate, stride) {
  const width = stride * size
  if (samples.length < 2 * width) return []
  const window = Float64Array.from(
    { length: width },
    (_, i) => 0.5 - 0.5 * Math.cos((tau * i) / width)
  )
  const cut = new Float32Array(size)
  for (let i = 0; i < width; i++) cut[Math.floor(i / stride)] += (window[i] * samples[i]) / stride
  const spectrum = math.cycleSpectrum(cut)
  const power = Array.from(
    { length: size / 2 },
    (_, i) => spectrum[2 * i] ** 2 + spectrum[2 * i + 1] ** 2
  )
  const peak = Math.max(...power)
  if (peak < power.reduce((a, b) => a + b, 0) * 0.016) return []
  const floor = peak * 0.0001
  const peaks = []
  for (let i = 2; i < power.length - 1; i++)
    if (power[i] > floor && power[i] > power[i - 1] && power[i] >= power[i + 1]) peaks.push(i)
  return peaks
    .sort((a, b) => power[b] - power[a])
    .slice(0, 3 * limits.modes)
    .map((i) => track(samples, rate, window, i))
    .filter((group) => group.length)
}

function ringing({ samples, rate }) {
  let peak = 0
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]))
  const start = samples.findIndex((x) => Math.abs(x) >= peak * 0.15)
  const audio = samples.subarray(start + Math.round(rate * 0.003))
  const found = []
  // The long window separates neighbours. The short one catches fast
  // decays. Keep the more consistent estimate where both heard a peak.
  const strides = new Set([19000, 50000].map((hz) => Math.max(1, Math.round(rate / hz))))
  const groups = [...strides].flatMap((stride) => search(audio, rate, stride))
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
