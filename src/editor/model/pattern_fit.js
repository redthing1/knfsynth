;(function (M) {
  'use strict'

  // pad and modulator IDs are local to each patch. a number in one sound
  // says nothing about the role of the same number in another.
  function assignments(sources, targets, uses) {
    const rows = sources
      .filter((source) => uses.has(source.id))
      .map((source) => {
        const same = targets.filter((m) => m.name.toLowerCase() === source.name.toLowerCase())
        return {
          source,
          count: uses.get(source.id),
          targets,
          to: targets.includes(source) ? source : same.length === 1 ? same[0] : undefined
        }
      })
    for (const row of rows) {
      if (row.source.kind !== 'pad' || row.to) continue
      const keyed = targets.find((pad) => pad.key === row.source.key)
      if (keyed && !rows.some((other) => other.to === keyed)) row.to = keyed
    }
    return rows
  }

  const atStrike = (patch, keep) =>
    patch.mods.filter((m) => m.kind === 'lfo' && (m.clock === 2 || keep?.has(m.id)))

  function patternFit(original, sound) {
    if (original.device !== sound.device) throw Error('Choose the same instrument')
    const uses = new Map()
    const count = (id) => uses.set(id, (uses.get(id) || 0) + 1)
    for (const e of original.seq.events) {
      if (e.pad) count(e.pad)
      for (const id of Object.keys(e.holds)) count(id)
    }
    // keep dormant holds when transposing or remapping the current sound.
    const lfos = atStrike(sound, original === sound ? uses : null)
    const rows = [
      ...assignments(original.pads, sound.pads, uses),
      ...assignments(original.mods, lfos, uses)
    ]
    const route = new Map(rows.map((row) => [row.source.id, row]))

    // undefined still needs a decision. null means the player chose to skip it.
    // listen to the assigned rows immediately, even in an unfinished kit.
    function build(shift = 0) {
      const patch = M.copy({ ...sound, seq: original.seq })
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
          const lfo = row.to
          if (!lfo) skipped++
          else if (lfo.id in holds) throw Error(lfo.name + ' · two holds on one hit')
          else holds[lfo.id] = value
        }
        hit.holds = holds
        if (sound !== original) hit.id = M.uid(patch)
        events.push(hit)
      }
      patch.seq.events = events
      const missing = [...unresolved]
      return { patch: M.validate(patch), missing, skipped }
    }
    return { rows, build }
  }

  Object.assign(M, { atStrike, patternFit })
})(KNF.Instruments)
