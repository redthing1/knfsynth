import { button, span } from './elements.js'

// native top-layer dialogs escape panel clipping and inherit the window theme.
function popup(anchor, title, child, point) {
  const dialog = document.createElement('dialog')
  dialog.className = 'kf-popup'
  dialog.anchor = anchor
  dialog.setAttribute('aria-label', title)
  dialog.append(child)
  anchor.closest('.knf').append(dialog)
  if (anchor.hasAttribute('aria-expanded')) anchor.setAttribute('aria-expanded', 'true')

  dialog.addEventListener('close', () => {
    dialog.remove()
    // a command may have opened a second dialog for the same anchor.
    const active = document.activeElement.closest('dialog[open]')
    if (active?.anchor === anchor) return
    if (anchor.hasAttribute('aria-expanded')) anchor.setAttribute('aria-expanded', 'false')
    if (active && !active.contains(anchor)) return
    if (anchor.isConnected) anchor.focus({ preventScroll: true })
  })
  dialog.addEventListener('pointerdown', (e) => {
    if (e.target === dialog) dialog.close()
  })
  dialog.showModal()

  const box = anchor.getBoundingClientRect()
  const x = point?.x ?? box.left
  const y = point?.y ?? box.bottom + 4
  const above = point ? y - dialog.offsetHeight : box.top - dialog.offsetHeight - 4
  const top = y + dialog.offsetHeight <= innerHeight - 6 ? y : above
  dialog.style.left = Math.max(6, Math.min(innerWidth - dialog.offsetWidth - 6, x)) + 'px'
  dialog.style.top = Math.max(6, top) + 'px'
  return dialog
}

function openMenu(anchor, name, options, selected, choose, point) {
  if (!options.length) return
  const commands = selected == null
  const list = document.createElement('div')
  list.setAttribute('role', commands ? 'menu' : 'listbox')
  list.setAttribute('aria-label', name)
  const items = options.map(({ name, icon, hint }, i) => {
    const b = button(name, {
      text: name,
      icon,
      style: 'menu-item',
      action: () => {
        dialog.close()
        choose(i)
      }
    })
    if (hint) b.append(span('kf-hint', hint))
    b.tabIndex = i === (selected ?? 0) ? 0 : -1
    b.setAttribute('role', commands ? 'menuitem' : 'option')
    if (!commands) b.setAttribute('aria-selected', i === selected)
    list.append(b)
    return b
  })
  const dialog = popup(anchor, name, list, point)
  items[selected ?? 0].focus()
  list.addEventListener('keydown', (e) => {
    const delta = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key]
    const index = items.indexOf(document.activeElement)
    if (delta) items[(index + delta + items.length) % items.length].focus()
    else if (e.key === 'Home') items[0].focus()
    else if (e.key === 'End') items.at(-1).focus()
    else return
    e.preventDefault()
  })
  return dialog
}

function openCommands(anchor, name, items, point) {
  return openMenu(anchor, name, items, null, (i) => items[i].action(anchor), point)
}

function onContext(node, show) {
  function invoke(e) {
    if (e.defaultPrevented || e.target.closest('input,textarea,[contenteditable]')) return
    const mouse = e.type === 'contextmenu' && (e.clientX || e.clientY)
    const point = mouse ? { x: e.clientX, y: e.clientY } : undefined
    if (show(e.target, point)) e.preventDefault()
  }
  node.addEventListener('contextmenu', invoke)
  node.addEventListener('keydown', (e) => {
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) invoke(e)
  })
}

export { popup, openMenu, openCommands, onContext }
