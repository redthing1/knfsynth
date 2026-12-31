import { limits } from '../../knf/patch/catalog.js'
import { clamp } from './patch.js'

// Each bar has its own pitch and decay range. Prefer the one under the
// finger, then the closest sounding pitch that can carry the whole ring.
export function fitRing(offsets, selected, min, max, target) {
  const span = limits.modeCents
  const eps = 1e-8
  let best
  for (const [i, offset] of offsets.entries()) {
    const { cents, length } = target(i)
    if (!(Math.abs(cents) <= span + eps && length >= min - eps && length <= max + eps)) continue
    const distance = Math.abs(cents - offset)
    if (i === selected || !best || distance < best.distance) best = { i, cents, length, distance }
    if (i === selected) break
  }
  if (!best) return
  const { i, cents, length } = best
  return { i, cents: clamp(cents, -span, span), length: clamp(length, min, max) }
}
