import { row, span } from '../fabric/elements.js'
import { level, pair } from '../workspace/controls.js'
import { motion } from '../workspace/live.js'

export function triggerMeter(m, edge) {
  let peak = 0,
    last = -1,
    flash = -1
  return motion(edge, (info) => {
    const now = info.seconds
    if (now < last || !m.on) {
      peak = 0
      flash = -1
    }
    const meter = info.levels?.[m.id]
    if (meter?.output) flash = now + 0.12
    peak = Math.max(meter?.input ?? 0, peak - 3 * Math.max(0, now - last))
    edge.style.setProperty('--peak', peak)
    edge.classList.toggle('fired', now < flash)
    last = now
  })
}

// Compare the peak between frames with the threshold on the same rail.
export function triggerFields(m) {
  const edge = triggerMeter(m, level(m, 'threshold', 'trigger-threshold'))
  return row('trigger-fields', span('pair-name', 'Threshold'), edge, pair(m, 'gap'))
}
