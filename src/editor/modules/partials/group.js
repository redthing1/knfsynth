import { limits } from '../../../knf/patch/catalog.js'
import { row, short } from '../../fabric/elements.js'
import { bank } from '../../model/bank.js'
import { part, editor } from '../../workspace/context.js'
import { bandRoute } from '../../workspace/groups.js'
import { bandEffect } from '../../workspace/insert_actions.js'
import { listen, tap } from '../../workspace/listening.js'
import { live } from '../../workspace/live.js'
import { say } from '../../workspace/messages.js'
import { open } from '../../workspace/navigation.js'
import { toneGroup } from '../tone_group.js'
import { regionToggle } from './region.js'
import { data, index } from './state.js'

export function group(m) {
  const s = editor.session,
    b = part(m.id)
  const fx = bandEffect(m, 'partial group')
  const select = toneGroup(m, 'Choose partial group', () => index(m))
  const split = short('Move group to a new source', 'To source', () => {
    try {
      const phases = {}
      if (s.monitor) listen('')
      const id = s.edit('Split partial group', (p) => bank.extract(p, b, m, phases).id, {
        phases
      })
      editor.view.drawingId = null
      open(id, true)
    } catch (e) {
      say(e.message)
    }
  })
  live(split, (n) => {
    const why = s.local
      ? 'Switch to Shared first'
      : !bank.canSplit(data(m))
        ? 'Select part of the bank'
        : b.sources.length >= limits.chain
          ? 'Source limit reached'
          : ''
    n.disabled = !!why
    n.title = why || n.getAttribute('aria-label')
  })
  return row('bank-group', select, regionToggle(m), tap(m, 'band'), bandRoute(m), fx, split)
}
