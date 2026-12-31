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

// Take the intervals from the lowest written pitch. On a kit, only the
// selected pad's pitch matters. The other MIDI keys are different pads.
export function noteSets(events = [], pad = '') {
  const pitches = events.filter((e) => (e.pad || '') === pad).map((e) => (pad ? e.pitch : e.key))
  if (!pitches.length) return scales
  const root = Math.min(...pitches)
  const notes = [...new Set(pitches.map((n) => (n - root) % 12))].sort((a, b) => a - b)
  if (notes.length < 2) return scales
  const rest = scales.filter(([, keys]) => String(notes) !== String(keys))
  return [['Pattern', notes], ...rest]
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
