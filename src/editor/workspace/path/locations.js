import { menu } from '../../fabric/controls.js'
import { cmd, pressed, row, short, span } from '../../fabric/elements.js'
import { symbol } from '../../fabric/symbols.js'
import { chain } from '../../model/chain.js'
import { editor } from '../context.js'
import { segments } from '../controls.js'
import { portName } from '../ports.js'
import { pathNames } from './preview.js'

export function pathItem(p, path, active, choose) {
  const { owner, index } = path
  const name = pathNames(path).join(' › ')
  const item = { ...cmd(name, () => choose(path)), current: path === active }
  if (owner?.kind === 'parallel') return { ...item, hint: owner.lanes.length + ' branches' }
  if (editor.session.owners.get(owner?.id)?.sources.includes(owner)) return item
  const order = chain.orderAt(p, path)
  const left = order[(index ?? order.length) - 1]
  let hint = order.length ? 'Before ' + order[0].name : 'Dry'
  if (left) hint = 'After ' + left.name + (chain.isMixer(left) ? ' joins' : '')
  return { ...item, hint }
}

function label({ name, node, band }) {
  return name || portName(node, band) + ' only'
}

function membersMenu(members, current, choose) {
  const group = members[0].node ? 'Sources' : 'Branches'
  const selected = members.includes(current)
  const name = selected ? label(current) : group
  const items = members.map((item) => {
    const hint = item.lane?.fx.map((m) => m.name).join(' › ')
    return { ...cmd(label(item), () => choose(item)), current: item === current, hint }
  })
  const picker = menu(
    'Choose from ' + group.toLowerCase(),
    items,
    [span('', name), symbol('down')],
    'key'
  )
  pressed(picker, selected)
  return picker
}

// Keep the entrance, new branch and join within reach at any depth.
// Only the repeating members of a large group go into a menu.
export function positionChoices(choices, active, at, select) {
  const current = choices.find(
    ({ path, index }) => path === active && (index == null || index === at)
  )
  if (!current) return null
  const choose = (item) => select(item.path, item.index)
  const members = choices.filter(({ node, lane }) => node || lane)
  if (choices.length <= 6 || members.length < 2) {
    const names = choices.map(label)
    const control = segments('Process', names, label(current), (_, index) => choose(choices[index]))
    control.classList.add('fx-locations')
    return control
  }

  const control = row('fx-locations collections')
  for (const item of choices) {
    if (item === members[0]) control.append(membersMenu(members, current, choose))
    if (item.lane || item.node) continue
    const key = short(item.name, item.name, () => choose(item), 'key')
    pressed(key, item === current)
    control.append(key)
  }
  return control
}
