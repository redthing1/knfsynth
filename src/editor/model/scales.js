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

// A register change is audible where it happens. Keep the whole phrase
// together whenever possible, even with missing notes in a row of bars.
export function fitOctaves(pitches, count, available) {
  if (!pitches.length || !count) return
  let paths
  for (let i = 0; i < count; i++) {
    const note = pitches[i % pitches.length]
    const options = available(note, i)
    if (!options.length) return
    paths = options.map((shift) => {
      if (!paths) return { shift, cost: 0 }
      const cost = (path) => path.cost + Math.abs(path.shift - shift)
      // Break ties by keeping the earlier notes in their previous register.
      const previous = paths.reduce((a, b) => ((cost(a) - cost(b) || a.cost - b.cost) <= 0 ? a : b))
      return { shift, cost: cost(previous), previous }
    })
  }
  let path = paths.reduce((a, b) =>
    (a.cost - b.cost || Math.abs(a.shift) - Math.abs(b.shift)) <= 0 ? a : b
  )
  const steps = []
  for (let i = count - 1; i >= 0; i--) {
    steps[i] = pitches[i % pitches.length] + 12 * path.shift
    path = path.previous
  }
  return steps
}

export function fitPhrase(pitches, bounds) {
  return fitOctaves(pitches, bounds.length, (note, i) => {
    const [low, high] = bounds[i]
    const lo = Math.ceil((low - note) / 12 - 1e-8)
    const hi = Math.floor((high - note) / 12 + 1e-8)
    return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)
  })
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
  if (keys.at(-1) === 0) keys.reverse()
  return noteRun(keys, count, keys.indexOf(0))
}

export function noteRun(keys, count, centre = 0) {
  if (keys.length < 2) return
  const last = keys.length - 1
  if (count <= keys.length) {
    const before = centre - Math.floor((count - 1) / 2)
    const first = Math.max(0, Math.min(before, keys.length - count))
    return keys.slice(first, first + count)
  }
  return Array.from({ length: count }, (_, i) => keys[last - Math.abs((i % (2 * last)) - last)])
}
