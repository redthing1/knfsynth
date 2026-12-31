import { math } from '../../host/wasm/module.js'
import { shapes } from '../../knf/patch/catalog.js'
import { curve } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'

export function waveHeight(samples, at, gain) {
  const i = Math.min(Math.floor(at), samples.length - 2)
  const value = samples[i] + (at - i) * (samples[i + 1] - samples[i])
  return clamp(0.5 - gain * value, 0.014, 0.986)
}

export function waveLine(samples, span, gain) {
  const intervals = Math.min(samples.length, math.waveSamples) - 1
  return curve(intervals, (t) => waveHeight(samples, t * span, gain))
}

export function fit(gain, samples) {
  let peak = 0
  for (const value of samples) peak = Math.max(peak, Math.abs(value))
  return Math.min(gain, 0.48 / (peak || 1))
}

function unchanged(node, previous, edited) {
  // drawing strokes change the grid in place.
  if (edited && shapes[node.kind]) return false
  if (node.modFx?.length !== previous.modFx?.length) return false
  if (node.modFx?.some((fx, i) => !unchanged(fx, previous.modFx[i], edited))) return false
  for (const key in node) if (key !== 'modFx' && node[key] !== previous[key]) return false
  return true
}

// the next Wasm call owns the samples. keep only the finished drawing.
export function sourceTrace(draw) {
  let last, result
  return (frame, edited) => {
    const { rate, key, duration, scale, tone, inputs } = frame
    if (
      !last ||
      rate !== last.rate ||
      frame.bpm !== last.bpm ||
      frame.periods !== last.periods ||
      frame.clock !== last.clock ||
      frame.divided !== last.divided ||
      key !== last.key ||
      duration !== last.duration ||
      scale !== last.scale ||
      !unchanged(tone, last.tone, edited) ||
      inputs.length !== last.inputs.length ||
      inputs.some((n, i) => !unchanged(n, last.inputs[i], edited))
    ) {
      result = draw(frame)
      last = frame
    }
    return result
  }
}
