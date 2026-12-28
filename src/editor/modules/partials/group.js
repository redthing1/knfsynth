import { limits } from '../../../knf/patch/catalog.js'
import { menu } from '../../fabric/controls.js'
import { row, span, short, cmd } from '../../fabric/elements.js'
import { symbol } from '../../fabric/symbols.js'
import { bank } from '../../model/bank.js'
import { groups } from '../../model/groups.js'
import { part, editor } from '../../workspace/context.js'
import { bandRoute } from '../../workspace/groups.js'
import { insertButton } from '../../workspace/insert_actions.js'
import { listen, tap } from '../../workspace/listening.js'
import { live } from '../../workspace/live.js'
import { say } from '../../workspace/messages.js'
import { open } from '../../workspace/navigation.js'
import { regionToggle } from './region.js'
import { data, index } from './state.js'

export function group(m) {
  const s = editor.session,
    b = part(m.id)
  const lane = groups.bandTarget(b, m)
  const fx = insertButton(lane || m, {
    band: !lane,
    name: 'Process partial group before amp',
    destination: (lane?.name || 'Group') + ' → ' + b.amp.name
  })
  const select = menu(
    'Choose partial group',
    () => {
      const i = index(m),
        n = i + 1
      return [
        ['All'],
        ['None'],
        ['Invert'],
        ['Odd'],
        ['Even'],
        ['One', 'Only ' + n],
        ['Above', n + ' and above'],
        ['Below', n + ' and below'],
        ['Multiples', 'Multiples of ' + n]
      ].map(([key, label]) => cmd(label || key, () => s.reshape(m, (x) => bank.mask(x, key, i))))
    },
    span('group-size')
  )
  select.append(symbol('down'))
  const split = short('Split partial group into a new source', 'To source', () => {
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
      ? 'Switch to Shared to split the source'
      : !bank.canSplit(data(m))
        ? 'Select some of the partials'
        : b.sources.length >= limits.chain
          ? 'Source limit reached'
          : ''
    n.disabled = !!why
    n.title = why || n.getAttribute('aria-label')
  })
  live(
    select.querySelector('.group-size'),
    (el) => (el.textContent = data(m).group.reduce((x, y) => x + y) + ' / ' + data(m).group.length)
  )
  return row('bank-group', select, regionToggle(m), tap(m, 'group'), bandRoute(m), fx, split)
}
