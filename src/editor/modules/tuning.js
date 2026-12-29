import { limits } from '../../knf/patch/catalog.js'
import { cmd, row, short, span } from '../fabric/elements.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { symbol } from '../fabric/symbols.js'
import { canFollow } from '../model/oscillators.js'
import { subChoice, tuningChoice } from '../model/choices.js'
import { compactName, editor, get, part } from '../workspace/context.js'
import { number } from '../workspace/controls.js'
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

function lowerVoice(m, sameTone = false) {
  const item = audibleItem(
    sameTone ? 'Add sub from ' + compactName(m) : 'Add sine sub',
    () => subChoice(editor.session, part(m.id), m, sameTone),
    (sub) => together([m, sub])
  )
  if (sameTone) item.help = 'Copy tone controls and modulation. Follow ' + m.name + ' in pitch.'
  return item
}

export const subOptions = (m) => [lowerVoice(m), lowerVoice(m, true)]

function options(m) {
  const b = part(m.id)
  const parent = get(m.follows)
  const list = []
  if (parent) list.push(cmd('Edit with ' + parent.name, () => together([parent, m])))
  const linked = followers(m)
  for (const node of linked) list.push(cmd('Edit with ' + node.name, () => together([m, node])))
  if (b.sources.length < limits.chain) list.push(...subOptions(m))

  const choices = [null, ...b.sources.filter((other) => canFollow(b, m, other))]
  for (const ref of choices) {
    const name = ref ? 'Follow ' + ref.name : 'Played note'
    const item = audibleItem(name, () => tuningChoice(editor.session, m, ref))
    item.current = ref ? m.follows === ref.id : !m.follows
    list.push(item)
  }
  return list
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
    const name = 'Sub under ' + m.name
    const button = short(
      'Add sine sub under ' + m.name,
      '+ Sub',
      () => lowerVoice(m).action(),
      'key companion'
    )
    onContext(button, (_, point) => openCommands(button, name, subOptions(m), point))
    return button
  }
}
