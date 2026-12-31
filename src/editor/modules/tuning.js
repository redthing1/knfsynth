import { limits } from '../../knf/patch/catalog.js'
import { cmd, row, short, span } from '../fabric/elements.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { symbol } from '../fabric/symbols.js'
import { canFollow } from '../model/oscillators.js'
import { companionChoice, tuningChoice } from '../model/choices.js'
import { compactName, editor, get, part } from '../workspace/context.js'
import { number, pair } from '../workspace/controls.js'
import { cursor } from '../workspace/live.js'
import { fmt } from '../fabric/parameter.js'
import { audibleItem } from '../workspace/audition.js'
import { moduleMenu } from '../workspace/module_items.js'
import { openGroup } from '../workspace/navigation.js'

function together(nodes) {
  openGroup(
    'Tuning',
    nodes.map((node) => node.id + '.pitch')
  )
}

const followers = (m) => part(m.id).sources.filter((node) => node.follows === m.id)

function partner(m, mode, label) {
  const item = audibleItem(
    label,
    () => companionChoice(editor.session, part(m.id), m, mode),
    (added) => together([m, added])
  )
  if (mode === 'sub') item.help = 'Copy tone and modulation. Follow ' + m.name + ' in pitch.'
  if (mode === 'invert') item.help = 'Opposite polarity, a quarter cycle ahead of ' + m.name
  if (mode === 'twin') item.help = 'Keep a steady beat with ' + m.name + ' across the keyboard'
  return item
}

export const companions = (m) => [
  partner(m, 'sine', 'Add sine sub'),
  partner(m, 'sub', 'Add sub from ' + compactName(m)),
  partner(m, 'twin', 'Add detuned voice'),
  partner(m, 'invert', 'Add inverted voice')
]

function options(m) {
  const b = part(m.id)
  const parent = get(m.follows)
  const list = []
  if (parent) list.push(cmd('Edit with ' + parent.name, () => together([parent, m])))
  const linked = followers(m)
  for (const node of linked) list.push(cmd('Edit with ' + node.name, () => together([m, node])))
  if (b.sources.length < limits.chain) list.push(...companions(m))

  const choices = [null, ...b.sources.filter((other) => canFollow(b, m, other))]
  for (const ref of choices) {
    const name = ref ? 'Follow ' + ref.name : 'Played note'
    const item = audibleItem(name, () => tuningChoice(editor.session, m, ref))
    item.current = ref ? m.follows === ref.id : !m.follows
    list.push(item)
  }
  return list
}

export function phaseSetting(m) {
  if (!m.follows) return pair(m, 'phase')

  const reference = compactName(get(m.follows))
  const hand = span('phase-hand')
  const face = span('phase-dial', hand)
  const setting = pair(m, 'phase', ['Phase', face])
  face.hidden = true

  cursor(setting, (info, elapsed) => {
    const clock = info?.tuning?.[m.id]
    // above the visible beat range a moving hand would alias backwards.
    face.hidden = !clock || Math.abs(clock.hz) > 10
    if (face.hidden) return
    const title = 'Phase against ' + reference + ' · ' + fmt(clock.hz, 2) + ' Hz'
    if (face.title !== title) face.title = title
    const turn = clock.phase + 0.001 * elapsed * clock.hz
    hand.style.transform = 'rotate(' + turn + 'turn)'
  })
  return setting
}

export function fineTuning(m) {
  return row('tune-trims', number(m, 'cents'), number(m, 'offsetHz'))
}

export function tuning(m) {
  const ref = get(m.follows)
  const title = ref ? 'Tune ' + m.name + ' relative to ' + ref.name : 'Tune ' + m.name
  const label = ref ? compactName(ref) : 'Tune'
  const b = moduleMenu(title, () => options(m), span('', label), 'flat pitch-source')
  b.classList.toggle('following', !!ref)
  b.append(symbol('down'))
  return row('pair tuning', b, number(m, 'pitch', { arrows: true }))
}

export function companion(m) {
  const linked = followers(m)
  if (linked.length) {
    const name = linked.length === 1 ? linked[0].name : linked.length + ' linked'
    const button = short(
      'Edit ' + m.name + ' with ' + linked.map((n) => n.name).join(', '),
      span('', name),
      () => together([m, ...linked]),
      'key companion'
    )
    button.append(symbol('right'))
    return button
  }
  if (part(m.id).sources.length < limits.chain) {
    const name = 'Pair with ' + m.name
    const button = moduleMenu(name, () => companions(m), span('', '+ Pair'), 'key companion')
    button.append(symbol('down'))
    onContext(button, (_, point) => openCommands(button, name, companions(m), point))
    return button
  }
}
