import { labels, modulators, motionProcessors } from '../../knf/patch/catalog.js'
import { fader, number } from '../fabric/controls.js'
import { cmd, div, row, span } from '../fabric/elements.js'
import { Parameter } from '../fabric/parameter.js'
import { modulationChoice } from '../model/choices.js'
import { routeStart } from '../model/compose.js'
import { acceptChoice, audibleItem, listening } from './audition.js'
import { editor } from './context.js'
import { entries, showPicker } from './module_picker.js'

export function chooseMovement(anchor, { to, key }, select) {
  const s = editor.session
  const { amount } = routeStart(s.p, s.byId.get(to), key, s.local)
  const depth = new Parameter({
    ...s.parameterSettings({ kind: 'route', to, key }, 'amount'),
    initial: amount
  })
  const loop = listening()
  const keep = (link) => select(link, { created: true })
  const items = []
  for (const kind of modulators) {
    // Repeat gets its accents from a playing part. Processors with no
    // input yet have nothing to hear until connected.
    if (kind === 'repeat') continue
    const make = () => modulationChoice(s, kind, to, key, depth.value)
    if (kind === 'combine' || motionProcessors.includes(kind)) {
      items.push(cmd(labels[kind], () => acceptChoice(make, keep)))
      continue
    }
    const item = audibleItem(labels[kind], make, keep)
    item.trial.loop = loop
    items.push(item)
  }
  depth.onValue(() => loop.current?.refresh())
  const header = row(
    'preview-depth',
    span('', depth.name),
    fader(depth, { horizontal: true }),
    number(depth, { format: (x) => (x > 0 ? '+' : '') + depth.format(x) })
  )
  const list = div('')
  entries(list, 'New source', items, { columns: innerWidth >= 480 ? 2 : 1 })
  showPicker(anchor, 'New source', header, list)
}
