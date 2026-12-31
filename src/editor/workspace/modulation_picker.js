import { defs, hitClocks, labels, modulators, motionProcessors } from '../../knf/patch/catalog.js'
import { fader, number, select as picker } from '../fabric/controls.js'
import { cmd, div, row, span } from '../fabric/elements.js'
import { Parameter } from '../fabric/parameter.js'
import { blendChoice, modulationChoice } from '../model/choices.js'
import { hitResponse, hitSources } from '../model/hit_choices.js'
import { routeStart } from '../model/compose.js'
import { acceptChoice, audibleItem, listening } from './audition.js'
import { editor } from './context.js'
import { chooseInput } from './listen_input.js'
import { compareItems } from './model_comparison.js'
import { entries, showPicker } from './module_picker.js'
import { editInput } from './navigation.js'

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

// Start with this hand, then its neighbours in the same part.
function hitSelector(s, hands, to, change) {
  if (hands.length === 1) return null
  const owner = s.owners.get(to)
  const near = hands.findIndex((m) => s.owners.get(m.id) === owner)
  const at = hands.findIndex((m) => m.id === to)
  const options = hands.map((m) =>
    hands.some((other) => m.name === other.name && m !== other)
      ? { name: s.owners.get(m.id).name, hint: m.name }
      : m.name
  )
  return new Parameter({
    name: 'Hits from',
    options,
    initial: at < 0 ? Math.max(0, near) : at,
    change
  })
}

function pick(anchor, name, header, items, loop) {
  const list = div('')
  entries(list, name, compareItems(items, loop), { columns: innerWidth >= 480 ? 2 : 1 })
  showPicker(anchor, name, header, list)
}

export function chooseBlend(anchor, link, sources, select) {
  const mix = new Parameter(defs.combine.mix)
  const loop = listening()
  mix.onValue(() => loop.playing?.refresh({ sustain: true }))
  const items = sources.map(({ id, name }) =>
    audibleItem(name, () => blendChoice(editor.session, link, id, mix.value), select)
  )
  pick(anchor, 'Blend with', previewControl(mix), items, loop)
}

export function chooseMovement(anchor, { to, key }, select) {
  const s = editor.session
  const depth = previewDepth(s, to, key)
  const loop = listening()
  // Keep the dial in sync with each preview until the player sets a depth.
  let manual = false
  depth.onValue((p, external) => {
    if (external) return
    manual = true
    loop.playing?.refresh({ sustain: true })
  })
  function amountFor(sourceKind) {
    if (!manual) {
      const target = s.byId.get(to)
      depth.home = routeStart(s.p, target, key, { scope: s.local, sourceKind }).amount
      depth.set(depth.home, true)
    }
    return depth.value
  }
  const keep = (link) => select(link, { created: true })
  const together = (link) => {
    select(link)
    if (!editor.view.together) editInput(link.id)
  }
  const items = []
  for (const kind of modulators) {
    // Repeat gets its accents from a playing part. Processors with no
    // input yet have nothing to hear until connected.
    if (kind === 'repeat') continue
    const make = (id) => modulationChoice(s, kind, to, key, amountFor(kind), s.byId.get(id))
    if (kind === 'follower') {
      items.push(
        cmd(labels[kind] + '…', (button) => {
          amountFor(kind)
          chooseInput(button, {
            title: 'Follow',
            make,
            keep: together,
            depth: previewControl(depth),
            loop
          })
        })
      )
      continue
    }
    if (kind === 'combine' || motionProcessors.includes(kind)) {
      items.push(cmd(labels[kind], () => acceptChoice(make, keep)))
      continue
    }
    items.push(audibleItem(labels[kind], make, keep))
  }
  const header = previewControl(depth)
  const hands = hitSources(s, to)
  if (hands.length) {
    const hits = []
    const source = hitSelector(s, hands, to, () => {
      if (hits.includes(loop.playing)) loop.playing.refresh({ sustain: true })
    })
    if (source)
      header.append(row('preview-hits', 'Hits', picker(source, { arrows: false, icon: 'down' })))
    for (const kind of Object.keys(hitClocks)) {
      const name = 'Hit ' + (kind === 'hold' ? 'strength' : labels[kind].toLowerCase())
      const make = () => hitResponse(s, hands[source?.value ?? 0], kind, to, key, amountFor(kind))
      const item = audibleItem(name, make, together)
      if (!source) item.hint = hands[0].name
      hits.push(item.trial)
      items.push(item)
    }
  }
  pick(anchor, 'New source', header, items, loop)
}
