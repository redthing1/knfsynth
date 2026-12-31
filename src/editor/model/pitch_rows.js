import { stepCells, stepSources } from '../../knf/patch/catalog.js'
import { barPitches } from './bar_position.js'
import { patternLines } from './pattern_lane.js'
import { writtenPitch } from './scales.js'
import { stepScale } from './step_scale.js'
import { soundingTaps } from './tap_rows.js'

// Start at the picked note and wrap with the pattern. The key of a drum
// only selects a pad. Its pitch lane carries the actual line.
export function melodies(s, except, { event, noteLane } = {}, options) {
  const selected = s.byId.get(event)
  const voices = !s.kit && (noteLane === 'high' || noteLane === 'low')
  const phrases = []
  for (const { name, events } of patternLines(s.p, voices ? noteLane : 'accent')) {
    if (events.length < 2) continue
    const start = Math.max(
      0,
      events.findIndex((e) => e.step >= selected?.step)
    )
    const line = events.slice(start).concat(events.slice(0, start))
    if (!voices && selected?.step === line[0].step && selected.pad === line[0].pad)
      line[0] = selected
    const root = writtenPitch(line[0])
    const pitches = line.map((e) => writtenPitch(e) - root)
    if (pitches.some(Boolean)) phrases.push({ name: s.kit ? name : 'Melody', pitches })
  }
  return [...phrases, ...pitchRows(s, except, options)]
}

export function stepPitches(s, row, link) {
  const { semitones } = stepScale(s, link)
  if (!semitones) return
  return stepCells.slice(0, s.val(row, 'slots')).map((k) => semitones(s.val(row, k)))
}

// Borrow written intervals, independent of the held key or a moving Via.
export function pitchRows(s, except, { instrument, shape } = {}) {
  const rows = []
  function add(m, values, target) {
    const pitches = values.map((n) => Number(n.toFixed(2)))
    if (pitches.length < 2 || pitches.every((p) => p === pitches[0])) return
    if (rows.some((row) => String(row.pitches) === String(pitches))) return
    const pad = m.id && s.padFor(m)
    const name = pad && pad.name !== m.name ? pad.name + ' · ' + m.name : m.name
    rows.push({ name, pitches, target })
  }
  if (shape?.pitches) add(shape, shape.pitches)
  for (const m of s.byId.values()) {
    if (m === except || m === instrument) continue
    if (m.kind === 'body') {
      const keys = barPitches(s, m)
      if (!keys) continue
      const steps = keys.map((key) => key - keys[0])
      add(m, steps)
    } else if (m.kind === 'echo') {
      const steps = soundingTaps(s, m).map((t) => s.val(m, t.key))
      add(m, steps)
    }
  }
  for (const link of s.p.links) {
    const row = s.byId.get(link.from)
    if (row === except || !stepSources.includes(row.kind)) continue
    const pitches = stepPitches(s, row, link)
    if (pitches) add(row, pitches, s.byId.get(link.to).name)
  }
  return rows.map(({ name, pitches, target }) => {
    const shared = target && rows.filter((r) => r.name === name).length > 1
    return { name: shared ? name + ' · ' + target : name, pitches }
  })
}
