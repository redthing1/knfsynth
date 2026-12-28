import { labels } from '../../knf/patch/catalog.js'
import { addSource } from './compose.js'
import { replace, exchangePlan } from './exchange.js'
import { copy, lookup } from './patch.js'
import { inputSettings } from './oscillators.js'
import { validate } from './material.js'

// the candidate and the committed edit go through the same patch operation.
// only listening needs a copy. the live session owns undo, ids and local scope.
function preview(session, owner, apply) {
  const patch = copy(session.p)
  const part = owner && patch.parts.find((b) => b.id === owner.id)
  apply(patch, part)
  const padId = part?.pad || session.pad
  const pad = patch.pads.find((d) => d.id === padId)
  const parts = part ? [part] : patch.parts.filter((b) => b.pad === padId)
  return { patch: validate(patch), pad, parts, scope: session.scope }
}

function choice(session, owner, name, apply) {
  return {
    hear: () => preview(session, owner, apply),
    commit() {
      return session.edit(name, (p) => apply(p, owner))
    }
  }
}

export function sourceChoice(s, part, kind, target = null, mode = 0) {
  const settings = target ? inputSettings(kind, mode) : {}
  return choice(s, part, 'Add ' + labels[kind], (p, owner) => {
    const receiver = target && owner.sources.find((m) => m.id === target.id)
    if (target && !receiver) throw Error('Choose an oscillator in the same part')
    const next = addSource(p, owner, kind, settings, receiver)
    return s.localize(next, owner.pad, p)
  })
}

export function exchangeChoice(s, m, kind) {
  const owner = s.owners.get(m.id)
  return {
    ...exchangePlan(s.p, owner, m, kind),
    hear: () => preview(s, owner, (p) => replace(p, lookup(p, m.id), kind)),
    commit: () => s.swapModule(m, kind)
  }
}
