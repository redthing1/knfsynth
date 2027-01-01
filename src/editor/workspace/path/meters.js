import { span } from '../../fabric/elements.js'
import { meterScale, outletMeter } from '../../model/levels.js'
import { motion } from '../live.js'

function paint(bar, value) {
  bar.style.transform = 'scaleX(' + value + ')'
}

// The send shows just its own contribution. The two overlapping traces
// on the return include all inputs and ringing tails, before and after gain.
export function pathMeter(node) {
  const after = span('after')
  const meter = span('path-meter', after)
  meter.setAttribute('aria-hidden', 'true')
  if (node.kind === 'feed') {
    const peak = outletMeter(node, 1)
    return motion(meter, (info) => paint(after, peak(info)[0] / 100))
  }

  const before = span('before')
  meter.prepend(before)
  return motion(meter, (info) => {
    const levels = info.levels?.[node.id]
    paint(before, meterScale(levels?.input))
    paint(after, meterScale(levels?.output))
  })
}
