// the audio clock stays authoritative. interpolate between meter packets
// without asking the audio thread for a full patch snapshot on every frame.
export class Playhead {
  last
  origin
  frame
  due
  running = false

  hear(seconds, now, active) {
    const time = seconds * 1000
    const origin = now - time

    // an early packet can arrive while the last one is still on screen.
    // keep the unpainted time so the head does not jump ahead and stall.
    const interval = active && this.running && time > this.last ? time - this.last : 0
    const start = Math.max(this.due ?? now, this.frame ?? now)
    this.due = interval ? Math.min(now + 34, start + interval) : now

    if (!this.running || time <= this.last || Math.abs(origin - this.origin) > 60)
      this.origin = origin
    else this.origin += 0.2 * (origin - this.origin)
    this.running = active && time !== this.last
    this.last = time
  }

  // unlike a projected clock, a level must never run past a possible key-up.
  sampled(now) {
    this.frame = now
    return Math.min(0, now - this.due)
  }

  elapsed(now) {
    if (!this.running) return 0
    // allow for jitter in packet arrival, then stop if the host stops.
    return Math.min(50, now - this.origin - this.last)
  }
}

export function envelopePosition(age, gate, times, shape) {
  const { a, d, r } = times
  const held = (t) => {
    if (t < a) return shape.a * (t / a)
    if (t < a + d) return shape.a + shape.d * ((t - a) / d)
    const x = shape.a + shape.d
    const hold = Math.min(1, (t - a - d) / 180)
    return x + (releasePosition(shape) - x) * hold * (2 - hold)
  }

  if (age < 0) return null
  if (gate == null || age < gate) return { x: held(age), shape, gate: releasePosition(shape) }
  if (age >= gate + r) return null
  // a short note leaves the outline at its actual level. the dot still
  // travels to the release handle, while the level uses the played duration.
  const start = held(gate)
  const end = releasePosition(shape) + shape.r
  const fraction = (age - gate) / r
  return {
    x: start + (end - start) * fraction,
    sample: start + shape.r * fraction,
    shape,
    gate: start
  }
}

export const releasePosition = ({ a, d }) => Math.max(a + d + 0.04, 0.68)
