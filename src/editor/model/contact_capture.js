import { contactPoint, limits } from '../../knf/patch/catalog.js'
import { hann, powerSpectrum, strongestSpan } from './analysis.js'
import { recordedHits } from './captured_motion.js'
import { contact } from './contact.js'
import { clamp } from './patch.js'

// Fit one burst per attack. A quiet upper partial should neither create a
// second hit nor turn a narrow tap into a wide band of noise.
function colour(samples, rate, window, duration) {
  const stride = Math.max(1, Math.round(rate / 48000))
  const bin = rate / (stride * limits.tableSamples)
  const power = powerSpectrum(samples, window, stride, limits.tableSamples)
  const bins = power.subarray(0, Math.round(16000 / bin))
  const total = bins.reduce((sum, p) => sum + p, 0)
  function quantile(q) {
    let remaining = total * q
    for (let i = 0; i < bins.length; ++i) {
      remaining -= bins[i]
      if (remaining < 0) return bin * (i + 0.5 + remaining / bins[i])
    }
    return 0
  }
  const { hz, width } = contactPoint
  const centre = clamp(quantile(0.5), hz.min, hz.max)
  const spread = quantile(0.8) - quantile(0.2)
  // A short window spreads even a pure tone over several bins.
  const resolution = Math.min(1600, Math.max((2 * rate) / samples.length, 1600 / duration))
  const band = spread > resolution ? 1.4 * spread : 0
  return { hz: Math.round(centre), width: Math.min(width.max, Math.round(band)) }
}

function shape(cut, window, rate, offset) {
  const ms = rate / 1000
  const peak = strongestSpan(cut.subarray(0, Math.round(offset + 2 * ms)), Math.round(0.4 * ms))
  // The energy centroid of Contact's falling envelope sits about a
  // seventh of the way along its tail. Ignore energy before the peak.
  let energy = 0,
    moment = 0
  for (let i = Math.floor(peak.centre); i < cut.length; i++) {
    const e = (cut[i] * window[i]) ** 2
    energy += e
    moment += e * (i - peak.centre)
  }
  const rise = Math.max(contactPoint.rise.min, (peak.centre - offset) / ms)
  const decay = Math.max(contactPoint.decay.min, energy ? (7 * moment) / (energy * ms) : 0)
  return {
    ...colour(cut, rate, window, rise + decay),
    rise: Math.round(rise * 100) / 100,
    decay: Math.round(decay * 100) / 100
  }
}

export function recordedContacts(take) {
  const { samples, rate } = take
  const { hits } = recordedHits(take, 20)
  const span = hits.at(-1).at - hits[0].at
  if (span > contactPoint.at.max) throw Error('Choose hits within ' + contactPoint.at.max + ' ms')
  if (hits.length > limits.contacts) throw Error('Choose fewer hits')
  const ms = rate / 1000
  const width = Math.round(18 * ms)
  const taper = hann(2 * width).subarray(width)
  const points = []
  for (const { at, level } of hits) {
    // Keep the leading edge. Fade away the ringing body of the instrument.
    const start = Math.max(0, Math.round((at - 1) * ms))
    const cut = samples.subarray(start, start + width)
    points.push({
      ...contact.make(points, Math.round((at - hits[0].at) * 100) / 100),
      ...shape(cut, taper.subarray(0, cut.length), rate, at * ms - start),
      level: Math.round(85 * level)
    })
  }
  return points
}
