import { math } from '../../../host/wasm/module.js'
import { editor, part, signal } from '../../workspace/context.js'
import { cursor, triggerAge } from '../../workspace/live.js'
import { measure } from './playback.js'
import { data } from './state.js'

export function listening(m) {
  const s = editor.session
  return s.monitor === m.id ? s.band : ''
}

// the two decay clocks come from the playing source. extrapolate only
// between meter ticks, including a live change of the group's time scale.
function ringMeter(m, node, render) {
  const owner = part(m.id)
  let previous
  cursor(node, (info, elapsed) => {
    const now = triggerAge(info, owner) >= 0
    if (!now) {
      if (previous) render()
    } else {
      const times = info.decay?.[m.id]
      const step = (elapsed * 100) / signal(owner.amp, 'duration', info.controls)
      if (times)
        render(
          info,
          Math.max(0, times.age + step),
          Math.max(0, times.selected + step / signal(m, 'life', info.controls))
        )
      else if (previous !== info) render(info)
    }
    previous = now ? info : null
  })
  return () => {
    if (!previous) render()
  }
}

export function spectrumMeter(m, node, atRest, draw) {
  const size = data(m).group.length
  const values = new Float64Array(size * 2)
  const shifted = new Float64Array(size * 2)
  const levels = new Float64Array(size)
  const selectedLevels = new Float64Array(size)
  function render(info, age = 0, selected = 0) {
    const t = info?.cursor?.[m.id] ?? atRest()
    const region = measure(m, info, t)
    const { weights, gain, times } = region
    const heard = listening(m)
    const { points, rings } = data(m)
    math.spectrum(points, t, values)
    const groupValues = times ? math.spectrum(points, times, shifted) : values
    for (let i = 0; i < size; i++) {
      const amp = Math.hypot(values[i * 2], values[i * 2 + 1])
      const upper = times ? Math.hypot(groupValues[i * 2], groupValues[i * 2 + 1]) : amp
      const ring = rings?.[i]
      levels[i] =
        heard === 'band' ? 0 : amp * (1 - weights[i]) * (ring ? math.retention(age, ring) : 1)
      selectedLevels[i] =
        heard === 'rest'
          ? 0
          : upper * weights[i] * gain * (ring ? math.retention(selected, ring) : 1)
    }
    draw(levels, selectedLevels, region)
  }
  return ringMeter(m, node, render)
}
