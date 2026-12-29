import { div, short } from '../fabric/elements.js'
import { optionList, popup, positionPopup } from '../fabric/menu.js'
import { endAudition, listening } from './audition.js'

export function entries(list, name, options, layout) {
  const items = optionList(
    name,
    options,
    null,
    (i) => {
      const dialog = list.closest('dialog')
      dialog.close()
      options[i].action(dialog.anchor)
    },
    layout
  )
  list.replaceChildren(items)
  list.fitMenu = layout?.columns > 1 ? items.fitMenu : undefined
  // A different bar or destination can grow the list below its anchor.
  const dialog = list.closest('dialog[open]')
  if (dialog) {
    list.fitMenu?.(dialog)
    dialog.scrollTop = 0
    const { left, top } = dialog.getBoundingClientRect()
    positionPopup(dialog, left, top)
  }
}

// hovering previews the route. a latched audition keeps its place while
// the player moves the pointer or switches to another input or branch.
export function effectList(name, describe) {
  const list = div('')
  let items = []
  let pointed
  const loop = listening(update)
  const active = () => loop.current && items.find((o) => o.trial === loop.current)

  function update() {
    const playing = active()
    describe(playing || pointed, !!playing)
  }
  function visit(item) {
    pointed = item
    update()
  }
  function replace(options) {
    const playing = active()
    items = options
    const next = playing && items.find((o) => o.effect === playing.effect)
    for (const item of items) if (item.trial) item.trial.loop = loop

    const columns = Math.min(3, Math.ceil(items.length / 11))
    const previous = pointed?.effect && items.find((o) => o.effect === pointed.effect)
    const selected = next || items.find((o) => o.current) || previous || items[0]
    entries(list, name, items, { columns, visit, focus: items.indexOf(selected) })
    visit(selected)
    if (next?.trial) next.trial.play()
    else endAudition()
  }
  function refresh() {
    update()
    loop.current?.refresh()
  }
  return { list, replace, refresh }
}

export function showPicker(anchor, name, header, list) {
  const picker = div('module-picker', header, list)
  picker.fitMenu = list.fitMenu
  const initial = list.querySelector('[tabindex="0"]')
  const dialog = popup(anchor, name, picker)
  initial.focus()
  return dialog
}

export function pickerButton(label, text, open, style) {
  const button = short(label, text, () => open(button), style)
  button.setAttribute('aria-haspopup', 'dialog')
  button.setAttribute('aria-expanded', 'false')
  return button
}
