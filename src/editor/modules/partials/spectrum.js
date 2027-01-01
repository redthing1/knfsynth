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
function ringMeter(m, node, render, probe) {
  const owner = part(m.id)
  let active,
    since = 0

  function update() {
    if (probe?.age != null) return render(undefined, probe.age)
    if (!active) return render()
    const times = active.decay?.[m.id]
    if (!times) return render(active)
    const step = (since * 100) / signal(owner.amp, 'duration', active.controls)
    render(
      active,
      Math.max(0, times.age + step),
      Math.max(0, times.selected + step / signal(m, 'life', active.controls))
    )
  }

  cursor(node, (info, elapsed) => {
    const previous = active
    active = triggerAge(info, owner) >= 0 ? info : null
    since = elapsed
    if (probe?.age != null) return
    if (previous !== active || active?.decay?.[m.id]) update()
  })

  return () => {
    if (!active || probe) update()
  }
}

export function spectrumMeter(m, node, atRest, draw, probe) {
  const size = data(m).group.length
  const values = new Float64Array(size * 2)
  const shifted = new Float64Array(size * 2)
  const levels = new Float64Array(size)
  const selectedLevels = new Float64Array(size)
  const initial = probe && new Float64Array(size)
  function render(info, age = 0, selected) {
    const t = info?.cursor?.[m.id] ?? atRest()
    const region = measure(m, info, t)
    const { weights, gain, times } = region
    const groupAge = selected ?? age / region.life
    probe?.show(age)
    const heard = listening(m)
    const { points, rings } = data(m)
    math.spectrum(points, t, values)
    const groupValues = times ? math.spectrum(points, times, shifted) : values
    for (let i = 0; i < size; i++) {
      const amp = Math.hypot(values[i * 2], values[i * 2 + 1])
      const upper = times ? Math.hypot(groupValues[i * 2], groupValues[i * 2 + 1]) : amp
      const ring = rings?.[i]
      const plain = heard === 'band' ? 0 : amp * (1 - weights[i])
      const group = heard === 'rest' ? 0 : upper * weights[i] * gain
      if (initial) initial[i] = plain + group
      levels[i] = plain * (ring ? math.retention(age, ring) : 1)
      selectedLevels[i] = group * (ring ? math.retention(groupAge, ring) : 1)
    }
    draw(levels, selectedLevels, region, initial)
  }
  return ringMeter(m, node, render, probe)
}
