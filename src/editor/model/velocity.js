import { clamp } from './patch.js'

// a small landing at either edge makes both extremes easy to hit, even
// on the short black keys. the centre keeps the familiar playing level.
function strike(position, low, centre, high) {
  const x = clamp((position - 0.5) / 0.45, -1, 1)
  const span = x < 0 ? centre - low : high - centre
  return Math.round(centre + x * span)
}

export function keyVelocity(soft, position) {
  if (soft) return 48
  return position == null ? 106 : strike(position, 1, 88, 127)
}

export function padVelocity(pad, alternate, position = 0.5) {
  const split = pad.altMax
  // keep the stroke on a MIDI round trip. where the split reserves no
  // notes for this button, only the explicit stroke can select it.
  const low = !alternate && split < 127 ? split + 1 : 1
  const high = alternate && split > 0 ? split : 127
  const centre = clamp(alternate ? 58 : 110, low, high)
  return strike(position, low, centre, high)
}
