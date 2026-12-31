const clamp = (x, max = 1) => Math.max(0, Math.min(x, max))
const speed = (fine) => (fine ? 0.1 : 1)

// Slide away from a single axis to slow it down. Come closer to leave
// precision mode, so a small wobble can't keep switching the scale.
export const fineTouch = (distance, active) => Math.abs(distance) >= (active ? 18 : 32)

// Plots use the original point for hit testing. Relative edits accumulate
// only the distance travelled at each speed, even when Shift changes.
export function relativeMotion() {
  let x = 0,
    y = 0
  let dx = 0,
    dy = 0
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

// slide across notes until the finger commits to one. give a pressure
// gesture some room to drift sideways before it starts bending the note.
export function keyMotion(x, y, initial, locked = false) {
  const travel = (pixels, slack) => {
    const distance = Math.abs(pixels) - slack
    return distance > 0 ? Math.sign(pixels) * clamp(distance / 80) : 0
  }
  let centre = locked ? x : null
  return (nextX, nextY) => {
    const rise = y - nextY
    if (centre === null) {
      const across = Math.abs(nextX - x)
      if (Math.max(across, Math.abs(rise)) < 4) return
      if (across > Math.abs(rise)) return { glide: true }
      centre = nextX
    }
    return {
      pressure: clamp(initial + travel(rise, 4)),
      bend: travel(nextX - centre, locked ? 4 : 10)
    }
  }
}

// Give each interval equal travel, including the value we picked up. This
// lets a drag return to a custom tuning exactly, even between two stops.
function stepped(p, stops, travel) {
  const run = stops.length - 1
  const spacing = travel ? travel / run : Math.min(12, Math.max(3, 200 / run))
  let index = stops.indexOf(p.value)
  let position = index
  return (pixels) => {
    position = clamp(position + pixels / spacing, stops.length - 1)
    // A little hysteresis prevents flicker at the boundary.
    if (Math.abs(position - index) > 0.58) index = Math.round(position)
    p.set(stops[index])
  }
}

function continuous(p, travel, fine, pickup) {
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
  let position = pickup ?? start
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
export function adjustment(p, travel, pickup) {
  if (p.order) {
    const step = stepped(p, p.order)
    return (pixels, fine) => step(pixels * speed(fine))
  }
  const steps = p.step && (p.max - p.min) / p.step
  // Aim for three pixels per discrete step. Keep a normal sweep short,
  // even for a large seed range, and recover individual steps in Fine.
  const normal = travel || Math.min(288, Math.max(168, 3 * steps))
  let previous, move, stops
  return (pixels, fine = false) => {
    if (fine !== previous) {
      const distance = fine ? Math.max(normal, 3 * steps * speed(fine)) : normal
      const guide = !fine && p.stops
      stops = guide ? p.positions(guide) : undefined
      move = stops
        ? stepped(p, stops, travel)
        : continuous(p, distance, fine, fine ? undefined : pickup)
      pickup = undefined
      previous = fine
    }
    if (pixels) move(pixels)
    return stops
  }
}

// the centre of each button is a named value. leave a small plateau at
// each stop, stretching the gaps to keep every blend reachable.
export function stopMotion(count, width, control) {
  const last = count - 1
  const indices = Array.from({ length: count }, (_, i) => i)
  for (const mark of control?.detents ?? []) indices.push(control.fraction(mark) * last)
  const stops = [...new Set(indices)].sort((a, b) => a - b)
  const step = width / count
  let current = control ? control.fraction() * last : undefined
  let relative = false

  return (x, delta, fine) => {
    if (fine && current !== undefined) relative = true
    if (relative) {
      current = clamp(current + delta * count, last)
      return current
    }

    const index = clamp(x * count - 0.5, last)
    const i = Math.max(
      1,
      stops.findIndex((v) => v >= index)
    )
    const start = stops[i - 1],
      end = stops[i]
    const pause = Math.min((end - start) * 0.15, 2 / step)
    const t = clamp((index - start - pause) / (end - start - 2 * pause))
    current = start + t * (end - start)
    return current
  }
}

// pick up each axis independently. subtract the first two pixels so
// crossing the threshold doesn't jump, even on a short trace.
export function plotAxis(control, size, travel = size) {
  const move = adjustment(control, travel)
  let previous = 0
  return (fraction, fine) => {
    const pixels = fraction * size
    const offset = Math.sign(pixels) * Math.max(0, Math.abs(pixels) - 2)
    move(offset - previous, fine)
    previous = offset
  }
}
