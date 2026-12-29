const clamp = (x, max = 1) => Math.max(0, Math.min(x, max))
const speed = (fine) => (fine ? 0.1 : 1)

// Slide away from a single axis to slow it down. Come closer to leave
// precision mode, so a small wobble can't keep switching the scale.
export const fineTouch = (distance, active) => Math.abs(distance) >= (active ? 18 : 32)

// Plots use the original point for hit testing. Relative edits accumulate
// only the distance travelled at each speed, even when Shift changes.
export function relativeMotion() {
  let x = 0, y = 0
  let dx = 0, dy = 0
  let slow = false
  return (nextX, nextY, shift, distance = 0) => {
    slow = fineTouch(distance, slow)
    const fine = shift || slow
    const scale = speed(fine)
    const stepX = (nextX - x) * scale
    const stepY = (nextY - y) * scale
    x = nextX
    y = nextY
    dx += stepX
    dy += stepY
    return { dx, dy, stepX, stepY, fine }
  }
}

// Give each interval equal travel, including the value we picked up. This
// lets a drag return to a custom tuning exactly, even between two stops.
function stepped(p) {
  const stops = p.stops.includes(p.value) ? p.stops : [...p.stops, p.value].sort((a, b) => a - b)
  const spacing = Math.min(12, Math.max(3, 200 / (stops.length - 1)))
  let index = stops.indexOf(p.value)
  let position = index
  return (pixels) => {
    position = clamp(position + pixels / spacing, stops.length - 1)
    // A little hysteresis prevents flicker at the boundary.
    if (Math.abs(position - index) > 0.58) index = Math.round(position)
    p.set(stops[index])
  }
}

function continuous(p, travel, fine) {
  const original = p.value
  const start = p.fraction()
  let position = start
  const radius = Math.min(0.02, 2.5 / travel)
  const marks = fine ? [] : p.detents.map((value) => ({ value, at: p.fraction(value) }))
  return (pixels) => {
    position = clamp(position + (pixels / travel) * speed(fine))
    if (Math.abs(position - start) < 1e-12) return p.set(original)
    for (const { value, at } of marks) {
      if (Math.abs(position - at) > radius) continue
      // A precise value near a mark must be free to move away from it.
      if (Math.abs(start - at) >= radius || (start - at) * (position - at) <= 0) {
        p.set(value)
        return
      }
    }
    p.set(p.at(position))
  }
}

// Integrate motion in the active scale. Changing precision starts from
// the audible value, without picking up any unused travel from a stop.
export function adjustment(p, travel = 168) {
  let previous, move
  return (pixels, fine = false) => {
    if (fine !== previous) {
      move = p.stops && !fine ? stepped(p) : continuous(p, travel, fine)
      previous = fine
    }
    if (pixels) move(pixels)
  }
}
