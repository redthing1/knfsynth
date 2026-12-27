;(function (M) {
  'use strict'

  const shift = M.limits.repeatShift
  const fields = {
    pitch: { name: 'Pitch', initial: 0, min: -shift, max: shift, unit: 'st' },
    gate: { name: 'Gate', initial: 70, min: 1, max: 100, unit: '%' },
    accent: { name: 'Accent', initial: 100, min: 1, max: 127 }
  }
  function initial() {
    return {
      action: 'hit',
      pitch: fields.pitch.initial,
      gate: fields.gate.initial,
      accent: fields.accent.initial
    }
  }

  function cell(session, rule, index, key) {
    const def = fields[key]
    const name = def.name + ' · step ' + (index + 1)
    const control = new KNF.Parameter({
      ...def,
      name,
      step: 1,
      initial: rule.grid[index][key],
      home: def.initial,
      change: () => session.finish(),
      settle: () => session.finish()
    })
    control.watch((p, external) => {
      if (external || rule.grid[index][key] === p.value || session.byId.get(rule.id) !== rule)
        return
      session.touch(name)
      session.reshape(rule, (grid) => {
        grid[index][key] = p.value
      })
    })
    return control
  }

  function assign(part, rule) {
    if (rule) part.rule = rule.id
    else delete part.rule
  }

  function hits(rule) {
    return rule.grid.slice(0, rule.length).map((row) => row.action === 'hit')
  }

  // keep the last complete pass separate from the one still arriving. the
  // audio engine supplies actual attacks including manual and pattern input.
  function hear(passes, rule, hit) {
    if (rule?.kind !== 'repeat') return
    let pass = passes.get(rule.id)
    if (hit.type === 'strike') {
      if (!rule.playback || !rule.on || !rule.channel || hit.channel !== rule.channel) return
      if (!pass) {
        pass = {}
        passes.set(rule.id, pass)
      }
      if (pass.incoming?.[0].channel !== hit.channel) pass.incoming = []
      pass.incoming.unshift(hit)
      if (pass.incoming.length > 8) pass.incoming.pop()
      return
    }

    if (hit.step >= rule.length || rule.grid[hit.step]?.action !== 'hit') return
    const mask = hits(rule)
    const shape = mask.join()
    if (!pass || pass.shape !== shape) {
      pass = { shape }
      passes.set(rule.id, pass)
    }
    pass.incoming = null
    const previous = pass.latest
    pass.latest = hit
    if (previous && hit.frame === previous.frame && hit.step === previous.step) {
      pass.live[hit.step].push(hit)
      return
    }
    if (!pass.live || hit.step <= previous.step) pass.live = []
    pass.live[hit.step] = [hit]
    if (mask.every((enabled, i) => !enabled || pass.live[i])) pass.complete = pass.live
  }

  function capture(rule, pass) {
    const cycle = pass?.shape === hits(rule).join() && pass.complete
    const steps = rule.grid.slice(0, rule.length)
    const notes = steps.map((row, i) => (row.action === 'hit' ? cycle?.[i] : null))
    if (!cycle || notes.includes(undefined) || !notes.some(Boolean))
      return { reason: 'Play a complete cycle first' }
    if (notes.some((chord) => chord?.length > 1))
      return { reason: 'Select a key order that plays one note at a time' }
    const played = notes.flat().filter(Boolean)
    const first = played[0]
    if (played.some((hit) => hit.pad !== first.pad))
      return { reason: 'Use a single pad for pitch capture' }

    const keys = played.map((hit) => hit.key)
    const low = Math.max(...keys) - M.limits.repeatShift
    const high = Math.min(...keys) + M.limits.repeatShift
    if (low > high) return { reason: 'The figure exceeds the pitch range' }
    const root = M.clamp(first.root, low, high)
    const offsets = notes.map((chord) => (chord ? chord[0].key - root : null))
    return first.pad ? { root, offsets, pad: first.pad } : { root, offsets }
  }

  function imprint(rule, take) {
    if (take.reason) throw Error(take.reason)
    rule.order = M.repeatOrder.last
    take.offsets.forEach((pitch, i) => {
      if (pitch !== null) rule.grid[i].pitch = pitch
    })
  }

  M.repeat = { initial, cell, assign, hear, capture, imprint }
})(KNF.Instruments)
