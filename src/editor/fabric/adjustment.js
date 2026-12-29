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
  // Give each mark a few pixels of its own. Pausing at a mark then
  // continuing the sweep should never skip the values on either side.
  const marks = fine ? [] : p.detents
  const pause = marks.length ? Math.min(4, (travel * 0.2) / marks.length) : 0
  const run = travel - marks.length * pause
  let start = run * p.fraction()
  const slots = marks.map((value) => {
    if (value < original) start += pause
    if (value === original) start += pause / 2
    return { value, at: run * p.fraction(value) }
  })
  let position = start
  return (pixels) => {
    position = clamp(position + pixels * speed(fine), travel)
    if (Math.abs(position - start) < 1e-12) return p.set(original)
    let x = position
    for (const { value, at } of slots) {
      if (x < at) break
      if (x <= at + pause) return p.set(value)
      x -= pause
    }
    p.set(p.at(x / run))
  }
}

// Integrate motion in the active scale. Changing precision starts from
// the audible value, without picking up any unused travel from a stop.
export function adjustment(p, travel) {
  const steps = p.step && (p.max - p.min) / p.step
  // Aim for three pixels per discrete step. Keep a normal sweep short,
  // even for a large seed range, and recover individual steps in Fine.
  const normal = travel || Math.min(288, Math.max(168, 3 * steps))
  let previous, move
  return (pixels, fine = false) => {
    if (fine !== previous) {
      const distance = fine ? Math.max(normal, 3 * steps * speed(fine)) : normal
      move = p.stops && !fine ? stepped(p) : continuous(p, distance, fine)
      previous = fine
    }
    if (pixels) move(pixels)
  }
}
