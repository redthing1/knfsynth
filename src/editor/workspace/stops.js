import { stopMotion } from '../fabric/adjustment.js'
import { group } from '../fabric/controls.js'
import { param, signal } from './context.js'
import { drag, field } from './controls.js'
import { activePlot } from './live.js'
import { inspectSettings } from './model_comparison.js'
import { showParam } from './readout.js'

// a tap lands on the named stop. after a deliberate move the centres
// of neighbouring buttons bound one continuous interval.
export function sweepStops(node, m, label, count, set, control) {
  drag(
    node,
    label,
    ({ x, w }) => ({
      owner: m,
      index: Math.min(count - 1, Math.floor(x * count)),
      move: stopMotion(count, w, control)
    }),
    (p, start) => {
      start.sliding ||= Math.abs(p.dx * p.w) >= 3
      if (!start.sliding) {
        if (p.ev.type === 'pointerup') set(start.index)
        return
      }
      const { stepX, fine } = p.travel('x')
      set(start.move(p.x, stepX, fine))
    }
  )
}

export function namedStops(m, key, options, preview, { assigned = false } = {}) {
  const control = param(m, key)
  const stops = options.map((item) => (typeof item === 'string' ? { name: item } : item))
  const at = (i) => control.at(i / (stops.length - 1))
  const inspect = inspectSettings(
    m,
    key,
    preview,
    stops.map((_, i) => at(i))
  )
  const strip = group(control, { style: 'shapes', options: stops, inspect })
  const view = field(m, key, strip, assigned)
  strip.title = (strip.title || control.name) + ' · Drag between stops'
  if (!assigned) strip.dataset.target = strip.dataset.control
  strip.fieldAt = () => control
  if (preview) strip.addEventListener('pointerdown', () => preview())
  sweepStops(
    strip,
    m,
    control.name,
    stops.length,
    (i) => {
      control.set(at(i))
      showParam(control)
    },
    control
  )
  activePlot(strip, m, (info) => {
    const value = info && signal(m, key, info.controls)
    if (value == null || value === control.value) {
      if (strip.style.getPropertyValue('--played')) strip.style.removeProperty('--played')
    } else {
      const position = control.fraction(value) * (stops.length - 1)
      strip.style.setProperty('--played', ((position + 0.5) * 100) / stops.length + '%')
    }
  })
  return view
}
