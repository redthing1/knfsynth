import { labels } from '../../knf/patch/catalog.js'
import { addSource } from './compose.js'
import { copy } from './patch.js'
import { inputSettings } from './oscillators.js'
import { validate } from './material.js'

// the candidate and the committed edit go through the same patch operation.
// only listening needs a copy. the live session owns undo, ids and local scope.
function choice(session, owner, name, apply) {
  return {
    hear() {
      const patch = copy(session.p)
      const part = patch.parts.find((b) => b.id === owner.id)
      apply(patch, part)
      const pad = patch.pads.find((d) => d.id === part.pad)
      return { patch: validate(patch), pad, parts: [part], scope: session.scope }
    },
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
