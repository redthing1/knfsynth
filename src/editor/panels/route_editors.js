import { div, gap, pressed, row, short, span } from '../fabric/elements.js'
import { optionList, popup } from '../fabric/menu.js'
import { symbol } from '../fabric/symbols.js'
import { editorChoice, editorSelection, routePath } from '../model/route_groups.js'
import { editor, get, routeGroupName } from '../workspace/context.js'
import { live } from '../workspace/live.js'
import { pickerButton } from '../workspace/module_picker.js'
import { openGroup } from '../workspace/navigation.js'

function count(groups) {
  return new Set(groups.flatMap((g) => [...g.ids])).size
}

function choose(anchor, title, groups) {
  const { session, view } = editor
  const current = get(view.route)
  const { active, pad } = editorChoice(session, groups, current)
  const board = view.together
  const chosen = new Set(
    board?.from === view.follow.from
      ? groups.filter((g) => g.links.some((l) => board.fields.has(routePath(l))))
      : [active]
  )

  function show(selection) {
    const { paths, route } = editorSelection(session, selection, current)
    dialog.close()
    openGroup(title, paths, { route })
  }

  const selected = () => groups.filter((g) => chosen.has(g))
  const open = short('Open selected editors', '', () => show(selected()), 'key open-editors')
  const all = short('Open all editors', 'All · ' + count(groups), () => show(groups))
  const wholePad =
    pad.length > 1 &&
    pad.length < groups.length &&
    short(
      'Open ' + active.pad.name + ' editors',
      active.pad.name + ' · ' + count(pad),
      () => show(pad),
      'key short-name'
    )
  const controls = row('editor-choices', all, wholePad, gap(), open)
  const items = groups.map((g) => ({
    name: routeGroupName(g),
    hint: String(g.ids.size),
    icon: 'check',
    inspect(button) {
      button.setAttribute('role', 'menuitemcheckbox')
      button.title = routeGroupName(g)
      button.setAttribute('aria-checked', chosen.has(g))
    }
  }))
  const list = optionList(
    title,
    items,
    null,
    (i) => {
      const group = groups[i]
      if (chosen.has(group)) chosen.delete(group)
      else chosen.add(group)
      list.children[i].setAttribute('aria-checked', chosen.has(group))
      update()
    },
    { focus: groups.indexOf(active) }
  )

  function update() {
    open.disabled = !chosen.size
    const total = count(selected())
    open.textContent = 'Open · ' + total
    open.setAttribute('aria-label', 'Open ' + total + (total === 1 ? ' editor' : ' editors'))
  }
  update()
  list.onkeydown = (event) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    open.click()
  }
  const dialog = popup(anchor, title, div('editor-picker', list, controls))
  list.children[groups.indexOf(active)].focus()
}

export function editorPicker(title, groups) {
  const from = editor.view.follow.from
  const button = pickerButton(
    'Choose editors · ' + title,
    [symbol('pads'), span('', 'Editors'), symbol('down')],
    (anchor) => choose(anchor, title, groups),
    'key together-button'
  )
  return live(button, (n) =>
    pressed(n, editor.view.together?.from === from && !editor.view.drawingId)
  )
}
