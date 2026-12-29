import { div, short } from '../fabric/elements.js'
import { optionList, popup } from '../fabric/menu.js'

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
  // A different bar or destination can grow the list below its anchor.
  const dialog = list.closest('dialog[open]')
  if (dialog) {
    dialog.scrollTop = 0
    const box = dialog.getBoundingClientRect()
    if (box.bottom > innerHeight - 6) dialog.style.maxHeight = innerHeight - box.top - 6 + 'px'
  }
}

export function showPicker(anchor, name, header, list) {
  popup(anchor, name, div('module-picker', header, list))
  list.querySelector('[tabindex="0"]').focus()
}

export function pickerButton(label, text, open, style) {
  const button = short(label, text, () => open(button), style)
  button.setAttribute('aria-haspopup', 'dialog')
  button.setAttribute('aria-expanded', 'false')
  return button
}
