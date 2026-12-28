import { cmd } from '../fabric/elements.js'
import { chain } from '../model/chain.js'
import { chainNodes, constituents, unique } from '../model/patch.js'
import { editor, part, strokeLabel } from './context.js'
import { ask } from './messages.js'
import { open } from './navigation.js'

function scoped(items, local = true) {
  const { session: s } = editor
  if (!s.local) return items
  const suffix = ' · ' + strokeLabel(s, local ? s.scope : 'both')
  return items.map((item) => ({ ...item, name: item.name + suffix }))
}

function siblings(p, m) {
  if (m.kind === 'part') return p.parts
  if (m.kind === 'lane') return chain.locate(p, m).stage.lanes
  const b = part(m.id)
  if (b) return constituents(b)
  return chain.isInsert(m) ? chainNodes(p.bus) : p.mods
}

function rename(m) {
  ask('Name', m.name, (name) =>
    editor.session.edit('Rename', (p) => {
      m.name = unique(
        siblings(p, m).filter((x) => x !== m),
        name
      )
    })
  )
}

function move(a, m, by) {
  const i = a.indexOf(m),
    j = i + by
  if (i < 0 || j < 0 || j >= a.length) return
  editor.session.edit('Move ' + m.name, () => {
    a.splice(i, 1)
    a.splice(j, 0, m)
  })
  if (m.kind !== 'part') open(m.id)
}

function changeOrder(a, m) {
  const i = a.indexOf(m),
    items = []
  if (i > 0 && a[i - 1].kind !== 'groups') items.push(cmd('Move earlier', () => move(a, m, -1)))
  if (i < a.length - 1) items.push(cmd('Move later', () => move(a, m, 1)))
  return items
}

export { scoped, changeOrder, rename }
