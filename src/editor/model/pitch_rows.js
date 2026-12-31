import { math } from '../../host/wasm/module.js'
import { stepCells, strikeMaps } from '../../knf/patch/catalog.js'
import { notes } from './notes.js'
import { bodySettings, strikeName } from './resonator.js'
import { stepScale } from './step_scale.js'
import { soundingTaps } from './tap_pitch.js'

// Borrow written intervals, independent of the held key or a moving Via.
export function pitchRows(s, except) {
  const rows = []
  function add(m, values, target) {
    const pitches = values.map((n) => Number(n.toFixed(2)))
    if (pitches.length < 2 || pitches.every((p) => p === pitches[0])) return
    if (rows.some((row) => String(row.pitches) === String(pitches))) return
    const pad = s.padFor(m)
    const name = pad && pad.name !== m.name ? pad.name + ' · ' + m.name : m.name
    rows.push({ name, pitches, target })
  }
  for (const m of s.byId.values()) {
    if (m === except) continue
    if (m.kind === 'body') {
      const model = bodySettings(s.val(m, 'modes'), (k) => s.val(m, k))
      if (strikeName(model) !== strikeMaps.bars) continue
      const keys = math.resonances(model).map((r) => notes.pitch(r.frequency))
      const steps = keys.map((key) => key - keys[0])
      add(m, steps)
    } else if (m.kind === 'echo') {
      const steps = soundingTaps(s, m).map((t) => s.val(m, t.key))
      add(m, steps)
    }
  }
  for (const link of s.p.links) {
    const row = s.byId.get(link.from)
    if (row === except || (row.kind !== 'steps' && row.kind !== 'variation')) continue
    const { semitones } = stepScale(s, link)
    if (!semitones) continue
    const keys = stepCells.slice(0, s.val(row, 'slots'))
    const steps = keys.map((k) => semitones(s.val(row, k)))
    add(row, steps, s.byId.get(link.to).name)
  }
  return rows.map(({ name, pitches, target }) => {
    const shared = target && rows.filter((r) => r.name === name).length > 1
    return { name: shared ? name + ' · ' + target : name, pitches }
  })
}
