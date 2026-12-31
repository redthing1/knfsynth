import { labels, modulators, motionProcessors } from '../../knf/patch/catalog.js'
import { fader, number } from '../fabric/controls.js'
import { cmd, div, row, span } from '../fabric/elements.js'
import { Parameter } from '../fabric/parameter.js'
import { modulationChoice } from '../model/choices.js'
import { routeStart } from '../model/compose.js'
import { acceptChoice, audibleItem, listening } from './audition.js'
import { editor } from './context.js'
import { compareItems } from './model_comparison.js'
import { entries, showPicker } from './module_picker.js'

export function previewControl(p) {
  return row(
    'preview-depth',
    span('', p.name),
    fader(p, { horizontal: true }),
    number(p, { format: (x) => (p.min < 0 && x > 0 ? '+' : '') + p.format(x) })
  )
}

export function previewDepth(s, to, key, bend) {
  const { amount } = routeStart(s.p, s.byId.get(to), key, { scope: s.local })
  const spec = s.parameterSettings({ kind: 'route', to, key }, 'amount')
  const initial = bend && spec.unit === 'st' ? Math.min(spec.max, bend) : amount
  return new Parameter({ ...spec, initial })
}

export function chooseMovement(anchor, { to, key }, select) {
  const s = editor.session
  const depth = previewDepth(s, to, key)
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
    items.push(audibleItem(labels[kind], make, keep))
  }
  depth.onValue(() => loop.playing?.refresh({ sustain: true }))
  const header = previewControl(depth)
  const list = div('')
  entries(list, 'New source', compareItems(items, loop), { columns: innerWidth >= 480 ? 2 : 1 })
  showPicker(anchor, 'New source', header, list)
}
