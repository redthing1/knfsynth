import { same } from './changes.js'
import { replaceHarmonics, spectrumOf } from './harmonics.js'
import { fitCycle, waveAt } from './wavetable.js'

function takeBand(samples, incoming, mode, group, side) {
  const wave = spectrumOf(samples)
  const from = spectrumOf(incoming)
  const changes = new Map()
  for (let h = 1; h < Math.min(from.size, wave.size); ++h) {
    const inside = group && h >= group[0] && h <= group[1]
    if ((side === 'Group' && !inside) || (side === 'Rest' && inside)) continue
    const level = from.level(h)
    const prior = wave.level(h)
    if (mode === 'Phase' && (prior <= 1e-6 || level <= 1e-6)) continue
    changes.set(h, {
      level: mode === 'Phase' ? prior : level,
      phase: mode === 'Level' && prior > 1e-6 ? wave.phase(h) : from.phase(h)
    })
  }
  return replaceHarmonics(wave, changes)
}

function mapRows(rows, change) {
  return rows.map(({ at, frames }) => ({
    at,
    frames: frames.map((frame) => ({ at: frame.at, samples: change(frame, at) }))
  }))
}

export function borrowWaves({ cycles: from }, { cycles: into }, { mode = 'Waves', side } = {}) {
  if (same(from.rows, into.rows)) return { cycles: into }
  const { group } = into
  if (side && !group) throw Error('Choose a harmonic group')
  if (mode === 'Phase' && into.blend === 'aligned') throw Error('Zero phase is on')

  // A complete swap takes the donor's frame layout. Keep the receiving
  // head, blend and split. The group still needs to fit a shorter period.
  if (mode === 'Waves' && !side) {
    const size = from.rows[0].frames[0].samples.length
    const min = group ? 2 * (group[1] + 1) : 0
    const rows =
      size >= min
        ? from.rows
        : mapRows(from.rows, (frame) => fitCycle(frame.samples, 2 ** Math.ceil(Math.log2(min))))
    return { cycles: { ...into, rows } }
  }

  // Sample the donor at the receiving knots. Preserve the other partials
  // including the top of a longer wave beyond the donor's resolution.
  const rows = mapRows(into.rows, (frame, y) =>
    takeBand(frame.samples, waveAt(from, frame.at, y), mode, group, side)
  )
  return { cycles: { ...into, rows } }
}
