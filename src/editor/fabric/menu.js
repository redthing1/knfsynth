import { button, row, span } from './elements.js'

// choose the nearest clear edge so the control and what it changes stay visible.
export function beside(rect, field, bounds) {
  const { width, height, edge, right, bottom } = bounds
  const x = (field.left + field.right) / 2
  const y = (field.top + field.bottom) / 2
  const across = Math.min(right - width, Math.max(edge, x - width / 2))
  const down = Math.min(bottom - height, Math.max(edge, y - height / 2))
  const choices = [
    { x: rect.right + edge, y: down, distance: rect.right - x },
    { x: rect.left - width - edge, y: down, distance: x - rect.left },
    { x: across, y: rect.bottom + edge, distance: rect.bottom - y },
    { x: across, y: rect.top - height - edge, distance: y - rect.top }
  ]
  return choices
    .filter((p) => p.x >= edge && p.x + width <= right && p.y >= edge && p.y + height <= bottom)
    .sort((a, b) => a.distance - b.distance)[0]
}

export function positionPopup(dialog, x, y) {
  dialog.style.left = Math.max(6, Math.min(innerWidth - dialog.offsetWidth - 6, x)) + 'px'
  dialog.style.top = Math.max(6, Math.min(innerHeight - dialog.offsetHeight - 6, y)) + 'px'
}

// native top-layer dialogs escape panel clipping and inherit the window theme.
function popup(anchor, title, child, point, avoid) {
  const origin = document.activeElement
  const dialog = document.createElement('dialog')
  dialog.className = 'kf-popup'
  dialog.anchor = anchor
  dialog.setAttribute('aria-label', title)
  dialog.append(child)
  anchor.closest('.knf').append(dialog)
  if (anchor.hasAttribute('aria-expanded')) anchor.setAttribute('aria-expanded', 'true')

  function place(at) {
    child.fitMenu?.(dialog)
    const box = anchor.getBoundingClientRect()
    if (avoid && !at) {
      const clear = beside(avoid.getBoundingClientRect(), box, {
        width: dialog.offsetWidth,
        height: dialog.offsetHeight,
        edge: 6,
        right: innerWidth - 6,
        bottom: innerHeight - 6
      })
      if (clear) return positionPopup(dialog, clear.x, clear.y)
    }
    const x = at?.x ?? box.left
    const y = at?.y ?? box.bottom + 4
    const above = at ? y - dialog.offsetHeight : box.top - dialog.offsetHeight - 4
    positionPopup(dialog, x, y + dialog.offsetHeight <= innerHeight - 6 ? y : above)
  }
  function realign() {
    // After rotation the old pointer position and column width no longer apply.
    dialog.style.left = ''
    place()
  }
  dialog.addEventListener('close', () => {
    window.removeEventListener('resize', realign)
    dialog.remove()
    // a command may have opened a second dialog for the same anchor.
    const active = document.activeElement.closest('dialog[open]')
    if (active?.anchor === anchor) return
    if (anchor.hasAttribute('aria-expanded')) anchor.setAttribute('aria-expanded', 'false')
    if (active && !active.contains(anchor)) return
    // A command can place the keyboard directly on what it revealed.
    if (
      anchor.isConnected &&
      (document.activeElement === origin || document.activeElement === document.body)
    )
      anchor.focus({ preventScroll: true })
  })
  dialog.addEventListener('pointerdown', (e) => {
    if (e.target === dialog) dialog.close()
  })
  dialog.showModal()
  place(point)
  window.addEventListener('resize', realign)
  return dialog
}

function optionList(name, options, selected, choose, { columns = 1, focus, visit, compact } = {}) {
  const commands = selected == null
  const list = document.createElement('div')
  if (compact) list.classList.add('compact')
  let rows
  function arrange(count) {
    columns = count
    rows = Math.ceil(options.length / count)
    list.classList.toggle('kf-columns', count > 1)
    list.style.setProperty('--rows', rows)
  }
  if (columns > 1) arrange(columns)
  const paired = options.some((o) => o.tool)
  const marked = options.some((o) => o.icon || o.current != null)
  list.setAttribute('role', paired ? 'group' : commands ? 'menu' : 'listbox')
  list.setAttribute('aria-label', name)
  // Opening or resizing a menu can place a different item under a still
  // pointer. Leave the preview on the keyboard selection until it moves.
  let lastVisit
  const preview = (item) => {
    if (lastVisit === item) return
    lastVisit = item
    visit(item)
  }
  const items = options.map(({ name, icon, hint, help, heading, current }, i) => {
    if (options[i].separate && i > 0) list.append(span('menu-divider'))
    if (heading) list.append(heading)
    const b = button(name, {
      text: name,
      icon: current ? 'check' : icon,
      style: 'menu-item',
      action: () => choose(i)
    })
    if (current) b.setAttribute('aria-current', 'true')
    if (marked && !icon && !current) b.prepend(span('kf-icon'))
    if (hint) b.append(span('kf-hint', hint))
    if (help) {
      b.title = help
      b.setAttribute('aria-description', help)
    }
    b.tabIndex = i === (focus ?? selected ?? 0) ? 0 : -1
    if (!paired) b.setAttribute('role', commands ? 'menuitem' : 'option')
    if (!commands) b.setAttribute('aria-selected', i === selected)
    options[i].inspect?.(b, i, options[i])
    const tool = options[i].tool
    if (tool) tool.tabIndex = b.tabIndex
    const entry = tool ? row('kf-option', b, tool) : b
    if (visit) {
      entry.addEventListener('pointermove', () => preview(options[i]))
      entry.addEventListener('focusin', () => preview(options[i]))
    }
    list.append(entry)
    return b
  })

  // Keep the preview buttons reachable at the current text size.
  if (commands && !options.some((o) => o.heading)) {
    list.fitMenu = (dialog) => {
      if (columns === 1 && dialog.scrollHeight > dialog.clientHeight) arrange(2)
      while (columns > 1) {
        if (
          dialog.scrollWidth <= dialog.clientWidth &&
          items.every((b) => b.scrollWidth <= b.clientWidth)
        )
          break
        arrange(columns - 1)
      }
    }
  }

  const position = (target) =>
    items.findIndex((item, i) => item === target || options[i].tool === target)
  let prefix = '',
    stroke = 0
  list.addEventListener('focusin', (e) => {
    const index = position(e.target)
    if (index < 0) return
    for (const [i, item] of items.entries()) {
      item.tabIndex = i === index ? 0 : -1
      if (options[i].tool) options[i].tool.tabIndex = item.tabIndex
    }
  })
  list.addEventListener('keydown', (e) => {
    const index = position(e.target)
    if (index < 0) return
    const horizontal = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    const delta = horizontal || { ArrowUp: -1, ArrowDown: 1 }[e.key]
    const tool = e.target !== items[index]
    const go = (i) => ((tool && options[i].tool) || items[i]).focus()
    if (horizontal > 0 && !tool && options[index].tool) options[index].tool.focus()
    else if (horizontal < 0 && tool) items[index].focus()
    else if (horizontal && columns > 1) {
      const column = (Math.floor(index / rows) + horizontal + columns) % columns
      const next = Math.min(items.length - 1, column * rows + (index % rows))
      const target = (horizontal < 0 && options[next].tool) || items[next]
      target.focus()
    } else if (horizontal && paired) {
      return
    } else if (delta) go((index + delta + items.length) % items.length)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(items.length - 1)
    else if (e.key.length === 1 && !e.altKey && !e.ctrlKey && !e.metaKey && e.key.trim()) {
      const now = performance.now()
      prefix = (now - stroke < 700 ? prefix : '') + e.key.toLowerCase()
      stroke = now
      const find = (text) => options.findIndex((o) => o.name.toLowerCase().startsWith(text))
      let match = find(prefix)
      if (match < 0) {
        prefix = e.key.toLowerCase()
        match = find(prefix)
      }
      if (match >= 0) go(match)
    } else return
    e.preventDefault()
  })
  return list
}

function openMenu(anchor, name, options, selected, choose, layout = {}) {
  if (!options.length) return
  const list = optionList(
    name,
    options,
    selected,
    (i) => {
      dialog.close()
      choose(i)
    },
    layout
  )
  // showModal can focus the first item and move the list's tab stop.
  const initial = list.querySelector('.menu-item[tabindex="0"]')
  const dialog = popup(anchor, name, list, layout.point, layout.avoid)
  initial?.focus()
  return dialog
}

function openCommands(anchor, name, items, point) {
  return openMenu(anchor, name, items, null, (i) => items[i].action(anchor), { point })
}

const contexts = new WeakSet()
export const hasContext = (node) => contexts.has(node)

function onContext(node, show) {
  contexts.add(node)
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

function holdMenu(target, prepare, point) {
  return setTimeout(() => {
    if (!target.isConnected) return
    prepare?.()
    const menu = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: point?.clientX,
      clientY: point?.clientY
    })
    if (target.dispatchEvent(menu)) return

    // The popup can cover the finger. Consume the release on the original
    // touch target before the browser clicks the command underneath.
    function release(e) {
      if (e.cancelable) e.preventDefault()
      target.removeEventListener('touchend', release)
      target.removeEventListener('touchcancel', release)
    }
    target.addEventListener('touchend', release)
    target.addEventListener('touchcancel', release)
  }, 450)
}

function holdForMenu(root, selector) {
  let start, timer
  const cancel = () => {
    clearTimeout(timer)
    start = null
  }
  root.addEventListener('pointerdown', (e) => {
    cancel()
    if (e.pointerType !== 'touch' || !e.isPrimary) return
    const target = e.target.closest(selector)
    if (!target || (target.closest('dialog') && !hasContext(target))) return
    start = e
    timer = holdMenu(target, null, e)
  })
  root.addEventListener('pointermove', (e) => {
    if (start && Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) >= 5) cancel()
  })
  for (const type of ['pointerup', 'pointercancel', 'contextmenu', 'blur'])
    window.addEventListener(type, cancel, true)
}

export { popup, optionList, openMenu, openCommands, onContext, holdMenu, holdForMenu }
