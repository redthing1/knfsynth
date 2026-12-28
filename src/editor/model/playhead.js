// the audio clock stays authoritative. interpolate between meter packets
// without asking the audio thread for a full patch snapshot on every frame.
export class Playhead {
  last
  origin
  running = false

  hear(seconds, now, active) {
    const time = seconds * 1000
    const origin = now - time
    if (!this.running || time <= this.last || Math.abs(origin - this.origin) > 60)
      this.origin = origin
    else this.origin += 0.2 * (origin - this.origin)
    this.running = active && time !== this.last
    this.last = time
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
    const sustain = t - a - d
    return x + ((releasePosition(shape) - x) * sustain) / (sustain + 280)
  }

  if (age < 0) return null
  if (gate == null || age < gate) return { x: held(age) }
  if (age >= gate + r) return null
  const start = held(gate)
  return { x: start + shape.r * ((age - gate) / r), gate: start }
}

export const releasePosition = ({ a, d }) => Math.max(a + d + 0.04, 0.68)
