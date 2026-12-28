import { blockedSources } from '../model/movements.js'
import { $ } from '../fabric/elements.js'
import { editor, get, tint } from './context.js'
import { insertDrop } from './insert_actions.js'

function modulationDrop(source, target) {
  const element = target?.closest('[data-target]')
  if (!element) return
  const [to] = element.dataset.target.split('.')
  if (blockedSources(editor.session.p, get(to)).has(source.id)) return
  return { element, commit: () => editor.redraw.routes(element, source.id) }
}

export function dragNode(start) {
  if (start.button !== 0 || !start.isPrimary || start.ctrlKey || start.metaKey || start.altKey)
    return
  const handle = start.target.closest('[data-source],[data-insert]')
  if (!handle) return
  const mod = !!handle.dataset.source
  const node = get(handle.dataset.source || handle.dataset.insert)
  const find = mod ? modulationDrop : insertDrop
  const mode = mod ? 'assigning' : 'routing'
  const root = $('#instrument')
  const tag = $('#drag')
  const listeners = new AbortController()
  const options = { signal: listeners.signal }
  let moving = false
  let drop

  function move(event) {
    if (event.pointerId !== start.pointerId) return
    const { clientX: x, clientY: y } = event
    if (!moving) {
      if (Math.hypot(x - start.clientX, y - start.clientY) < 5) return
      if (!handle.isConnected) return listeners.abort()
      moving = true
      root.classList.add(mode)
      handle.setPointerCapture(event.pointerId)
      tint(tag, node)
      tag.hidden = false
    }

    if (drop) delete drop.element.dataset.drop
    const target = document.elementFromPoint(x, y)
    drop = find(node, target, event)
    if (drop) drop.element.dataset.drop = drop.side || 'into'
    tag.textContent = drop?.label || node.name
    tag.style.left = Math.min(innerWidth - tag.offsetWidth - 2, x + 13) + 'px'
    tag.style.top = Math.max(2, y - 30) + 'px'
  }
  function end(event) {
    if (event.pointerId != null && event.pointerId !== start.pointerId) return
    listeners.abort()
    if (!moving) return
    tag.hidden = true
    root.classList.remove(mode)
    if (drop) delete drop.element.dataset.drop
    handle.addEventListener('click', (e) => e.stopImmediatePropagation(), {
      once: true,
      capture: true,
      signal: AbortSignal.timeout(150)
    })
    if (event.type === 'pointerup' && get(node.id) === node && drop?.element.isConnected)
      drop.commit()
  }
  window.addEventListener('pointermove', move, options)
  for (const name of ['pointerup', 'pointercancel', 'blur'])
    window.addEventListener(name, end, options)
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') end(event)
    },
    options
  )
}
