import { carries, fields } from '../../../knf/patch/catalog.js'
import { replace } from '../../model/compose.js'
import { copy, lookup, read } from '../../model/patch.js'
import { editor, part, soundingPitch, val } from '../../workspace/context.js'
import { response } from './curve.js'

function exchanged(m, kind, candidate) {
  const p = candidate || copy(editor.session.p)
  const next = lookup(p, m.id)
  if (!candidate) replace(p, next, kind)
  const other = { kind, driver: next.driver }
  for (const k of fields[kind]) other[k] = read(p, next, k, editor.session.scopeFor(m))
  return other
}

export function comparison(g, m, cut) {
  const ghost = g.trace('compared-response')
  let current, key, rate, alternative, field

  function draw() {
    if (!alternative || !current) return
    for (const k of fields[m.kind]) {
      if (k !== field && carries(m.kind, alternative.kind, k)) alternative[k] = current[k]
    }
    ghost(response(alternative, key, rate, cut).path)
  }

  function show(kind, port, value, patch, info) {
    if (value == null || value === (port ? val(m, port) : m.kind)) {
      alternative = null
      ghost('')
      return
    }
    if (!info || !alternative || alternative.kind !== kind || field !== port) {
      field = port
      alternative = port ? { kind, driver: m.driver, [port]: value } : exchanged(m, kind, patch)
      draw()
    }
    if (!info) return
    // the trial reuses the module id with the candidate's own port order.
    const played = info.controls?.[m.id]
    const model = { ...alternative }
    if (played)
      fields[kind].forEach((k, i) => {
        model[k] = played[i] ?? model[k]
      })
    const pitch = soundingPitch(part(m.id), info)
    ghost(response(model, pitch, rate, cut, null, info.cutoff?.[m.id]).path)
  }

  return {
    update(model, note, sampleRate) {
      current = model
      key = note
      rate = sampleRate
      draw()
    },
    model: (kind, patch, info) => show(kind, null, kind, patch, info),
    stop: (key) => (value, patch, info) => show(m.kind, key, value, patch, info)
  }
}
