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
  pickerContent(list, items)
}

export function pickerContent(list, items) {
  list.replaceChildren(items)
  list.fitMenu = items.fitMenu
  // Refit against the whole window. Near the right edge the old left
  // position would squeeze a new two-column list back into one.
  const dialog = list.closest('dialog[open]')
  if (dialog) {
    const { left, top } = dialog.getBoundingClientRect()
    dialog.style.left = ''
    list.fitMenu?.(dialog)
    dialog.scrollTop = 0
    positionPopup(dialog, left, top)
  }
}

// hovering previews the route. a latched audition keeps its place while
// the player moves the pointer or switches to another input or branch.
export function auditionList(name, describe, key) {
  const list = div('')
  let items = []
  let pointed
  const loop = listening(update)
  const active = () => loop.current && items.find((o) => o.trial === loop.current)

  function update() {
    const playing = loop.heard && items.find((o) => o.tool === loop.heard)
    describe(playing || pointed, !!playing)
  }
  function visit(item) {
    pointed = item
    update()
  }
  function match(item) {
    const id = item?.[key]
    return id != null && items.find((o) => o[key] === id)
  }
  function replace(options, columns = 1) {
    const playing = active()
    items = options
    const next = match(playing)
    for (const item of items) if (item.trial) item.trial.loop = loop
    const selected = next || items.find((o) => o.current) || match(pointed) || items[0]
    visit(selected)
    entries(list, name, items, { columns, visit, focus: items.indexOf(selected) })
    if (next?.trial) next.trial.play()
    else endAudition()
  }
  function refresh() {
    update()
    loop.current?.refresh()
  }
  return { list, replace, refresh, loop }
}

export function effectList(name, describe) {
  const choices = auditionList(name, describe, 'effect')
  return {
    ...choices,
    replace: (items) => choices.replace(items, Math.min(3, Math.ceil(items.length / 11)))
  }
}

export function showPicker(anchor, name, header, list, avoid) {
  const picker = div('module-picker', header, list)
  picker.fitMenu = (dialog) => list.fitMenu?.(dialog)
  const initial =
    list.querySelector('.menu-item[tabindex="0"]') || list.querySelector('[tabindex="0"]')
  const dialog = popup(anchor, name, picker, undefined, avoid)
  initial.focus()
  return dialog
}

export function pickerButton(label, text, open, style) {
  const button = short(label, text, () => open(button), style)
  button.setAttribute('aria-haspopup', 'dialog')
  button.setAttribute('aria-expanded', 'false')
  return button
}
