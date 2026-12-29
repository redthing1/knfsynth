import { uid } from './compose.js'
import { validate } from './material.js'
import { atStrike } from './pattern_lane.js'
import { copy } from './patch.js'

// pad and modulator IDs are local to each patch. a number in one sound
// says nothing about the role of the same number in another.
function assignments(sources, targets, uses) {
  const rows = sources
    .filter((source) => uses.has(source.id))
    .map((source) => {
      const choices = targets.filter((m) => m.kind === source.kind)
      const same = choices.filter((m) => m.name.toLowerCase() === source.name.toLowerCase())
      return {
        source,
        count: uses.get(source.id),
        targets: choices,
        to: choices.includes(source) ? source : same.length === 1 ? same[0] : undefined
      }
    })
  for (const row of rows) {
    if (row.source.kind !== 'pad' || row.to) continue
    const keyed = targets.find((pad) => pad.key === row.source.key)
    if (keyed && !rows.some((other) => other.to === keyed)) row.to = keyed
  }
  return rows
}

function patternFit(original, sound) {
  if (original.device !== sound.device) throw Error('Choose the same instrument')
  const uses = new Map()
  const count = (id) => uses.set(id, (uses.get(id) || 0) + 1)
  for (const e of original.seq.events) {
    if (e.pad) count(e.pad)
    for (const id of Object.keys(e.holds)) count(id)
  }
  // keep dormant holds when transposing or remapping the current sound.
  const matches = sound.mods.filter((m) => atStrike(m) || (sound === original && uses.has(m.id)))
  const rows = [
    ...assignments(original.pads, sound.pads, uses),
    ...assignments(original.mods, matches, uses)
  ]
  const route = new Map(rows.map((row) => [row.source.id, row]))

  // undefined still needs a decision. null means the player chose to skip it.
  // listen to the assigned rows immediately, even in an unfinished kit.
  function build(shift = 0) {
    const patch = copy({ ...sound, seq: original.seq })
    const occupied = new Set()
    const unresolved = new Set()
    const events = []
    let skipped = 0
    for (const hit of patch.seq.events) {
      if (hit.pad) {
        const row = route.get(hit.pad)
        if (row.to === undefined) unresolved.add(row)
        const pad = row.to
        if (!pad) continue
        const cell = pad.id + '.' + hit.step
        if (occupied.has(cell)) throw Error(pad.name + ' · two hits at step ' + (hit.step + 1))
        occupied.add(cell)
        hit.pad = pad.id
        hit.key = pad.key
      } else {
        hit.key += shift
      }

      const holds = {}
      for (const [id, value] of Object.entries(hit.holds)) {
        const row = route.get(id)
        if (row.to === undefined) unresolved.add(row)
        const mod = row.to
        if (!mod) skipped++
        else if (mod.id in holds) throw Error(mod.name + ' · two holds on one hit')
        else holds[mod.id] = value
      }
      hit.holds = holds
      if (sound !== original) hit.id = uid(patch)
      events.push(hit)
    }
    patch.seq.events = events
    const missing = [...unresolved]
    return { patch: validate(patch), missing, skipped }
  }
  return { rows, build }
}

export { patternFit }
