import { clamp } from './patch.js'

const scales = [
  ['Major', [0, 2, 4, 5, 7, 9, 11]],
  ['Minor', [0, 2, 3, 5, 7, 8, 10]],
  ['Major pentatonic', [0, 2, 4, 7, 9]],
  ['Minor pentatonic', [0, 3, 5, 7, 10]],
  ['Blues', [0, 3, 5, 6, 7, 10]],
  ['Whole tone', [0, 2, 4, 6, 8, 10]],
  ['Major triad', [0, 4, 7]],
  ['Minor triad', [0, 3, 7]]
]

// Drum MIDI keys select pads. The pitch lane holds the written intervals.
export const writtenPitch = (event) => (event.pad ? event.pitch : event.key)

export function noteSets(events = [], pad) {
  const pitches = events.filter((e) => (e.pad || '') === (pad?.id || '')).map(writtenPitch)
  if (!pitches.length) return scales
  const root = Math.min(...pitches)
  const notes = [...new Set(pitches.map((n) => (n - root) % 12))].sort((a, b) => a - b)
  if (notes.length < 2) return scales
  const rest = scales.filter(([, keys]) => String(notes) !== String(keys))
  return [[(pad?.name || 'Pattern') + ' scale', notes], ...rest]
}

export function tuningScales(s, m) {
  return noteSets(s.p.seq.events, s.padFor(m) || s.byId.get(s.pad))
}

// Place a phrase by octaves alone. Carry every register that fits the
// preceding notes, moving only when the next key can't reach one of them.
// Walking back selects a shared register wherever the line allows it.
export function fitPhrase(pitches, bounds) {
  if (!pitches.length) return
  const steps = bounds.map((_, i) => pitches[i % pitches.length])
  const shifts = []
  for (const [i, [low, high]] of bounds.entries()) {
    const lo = Math.ceil((low - steps[i]) / 12 - 1e-8)
    const hi = Math.floor((high - steps[i]) / 12 + 1e-8)
    if (lo > hi) return
    const previous = shifts.at(-1)
    shifts.push(previous ? previous.map((n) => clamp(n, lo, hi)) : [lo, hi])
  }
  let shift = 0
  for (let i = steps.length - 1; i >= 0; --i) {
    shift = clamp(shift, ...shifts[i])
    steps[i] += 12 * shift
  }
  return steps
}

export function degrees(notes, span) {
  const keys = []
  for (let octave = 0; octave <= span; octave += 12) {
    for (const step of notes) {
      if (step + octave > span) break
      keys.push(step + octave)
    }
  }
  return keys
}

// Start at the root. Centre a bipolar row around it. When the row
// outlasts the available notes, turn back without repeating an endpoint.
export function stepRun(notes, count, low, high) {
  const start = Math.floor(low / 12) * 12
  const keys = degrees(notes, high - start)
    .map((key) => key + start)
    .filter((key) => key >= low)
  if (keys.length < 2) return
  if (keys.at(-1) === 0) keys.reverse()
  const last = keys.length - 1
  if (count <= keys.length) {
    const before = keys.indexOf(0) - Math.floor((count - 1) / 2)
    const first = Math.max(0, Math.min(before, keys.length - count))
    return keys.slice(first, first + count)
  }
  return Array.from({ length: count }, (_, i) => keys[last - Math.abs((i % (2 * last)) - last)])
}
