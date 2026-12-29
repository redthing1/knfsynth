import { defs, imprintBands } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { strongestSpan } from './analysis.js'
import { stroke } from './stroke.js'

// Read up to the cursor. Three release times put older audio 60 dB down
// and keep scrubbing independent of the length of the recording.
function measure({ samples, rate }, ms) {
  const release = defs.imprint.r.initial
  const end = Math.min(samples.length, Math.max(3, Math.round((ms * rate) / 1000)))
  const span = Math.ceil((rate * 3 * release) / 1000)
  return math.imprint(samples.subarray(Math.max(0, end - span), end), rate, release)
}

export function imprintAt(take, ms) {
  if (take.samples.length < 3) return null
  const result = measure(take, ms)
  return result.level > 0.00001 ? result.source : null
}

// Keep the moment the player chose. Look for a contrasting colour in
// the same take, favouring audible differences over a fading noise floor.
export function partnerTime(take, time) {
  const { samples, rate } = take
  const length = (samples.length * 1000) / rate
  const first = measure(take, time)
  let score = -1,
    best = time
  const span = Math.ceil(samples.length / 12)
  for (let start = 0; start < samples.length; start += span) {
    const window = samples.subarray(start, start + span)
    const { centre, end } = strongestSpan(window, Math.round(rate * 0.024))
    if (!end) continue
    const ms = (1000 * (start + Math.min(window.length, centre + rate * 0.008))) / rate
    const other = measure(take, ms)
    if (other.level <= 0.00001) continue
    const distance = Math.abs(ms - time) / length
    let contrast = 0
    for (let j = 0; j < first.source.length; ++j)
      contrast += (first.source[j] - other.source[j]) ** 2
    const weight = Math.min(1, (16 * other.level) / Math.max(first.level, 0.00001))
    const change = (contrast + 1) * weight * Math.min(1, 5 * distance)
    if (change > score) {
      best = ms
      score = change
    }
  }
  return best
}

export const imprintEnd = (morph) => (morph > 50 ? 'to' : 'key')

export function heldTone(m) {
  const t = m.morph / 100
  return imprintBands.map(({ key, to }) => m[key] + t * (m[to] - m[key]))
}

// A single tone replaces only the selected end. A pair carries its own
// listening position. Both are independent of the original recording.
export function heldImprint(source, { to, morph = 0 } = {}) {
  const end = imprintEnd(morph)
  const tone = { motion: 0, morph: to ? morph : end === 'to' ? 100 : 0 }
  for (const [i, band] of imprintBands.entries()) {
    tone[to ? band.key : band[end]] = source[i]
    if (to) tone[band.to] = to[i]
  }
  return tone
}

// Store the colour before pitch and detail. A stroke can start by
// catching the shape on screen and continue straight into editing it.
export function freezeImprint(s, m, source) {
  const drawing = s.pending
  if (!drawing) s.begin('Freeze ' + m.name)
  let tone = { motion: 0 }
  if (source) {
    const follow = s.val(m, 'motion') * 0.01
    const heard = heldTone(m).map((old, i) => old + follow * (source[i] - old))
    tone = heldImprint(heard, m)
  }
  for (const [key, value] of Object.entries(tone)) s.update(m, key, value)
  if (!drawing) s.finish()
}

export function drawImprint(s, m, source) {
  if (s.val(m, 'motion') === 100) freezeImprint(s, m, source)
  const end = imprintEnd(s.val(m, 'morph'))
  return stroke(
    s,
    m,
    imprintBands.map((band) => band[end])
  )
}
