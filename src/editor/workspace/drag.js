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

function edgeOf(target, x, y) {
  const region = target?.closest('[data-paths], .desk-chain, .map-parts, .focus-row, #editors')
  if (!region) return
  const across = region.classList.contains('desk-chain')
  const position = across ? 'scrollLeft' : 'scrollTop'
  const limit = across
    ? region.scrollWidth - region.clientWidth
    : region.scrollHeight - region.clientHeight
  if (limit < 1) return

  const rect = region.getBoundingClientRect()
  const start = across ? x - rect.left : y - rect.top
  const end = across ? rect.right - x : rect.bottom - y
  const border = Math.min(23, (start + end) / 4)
  if (start < border && region[position] > 0)
    return { region, position, speed: -(border - start) / border }
  if (end < border && region[position] < limit - 0.5)
    return { region, position, speed: (border - end) / border }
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
  let drop, pointer, edge, frame, last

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

    pointer = event
    aim()
  }

  function aim() {
    const { clientX: x, clientY: y } = pointer
    const target = document.elementFromPoint(x, y)
    const next = edgeOf(target, x, y)
    // a quick drop on the last visible row must leave that row in place.
    if (next && (next.region !== edge?.region || next.speed * edge.speed < 0))
      last = performance.now() + 220
    edge = next
    if (edge && !frame) frame = requestAnimationFrame(scroll)

    if (drop) delete drop.element.dataset.drop
    drop = find(node, target, pointer)
    if (drop) drop.element.dataset.drop = drop.side || 'into'
    const label = drop?.label || node.name
    if (tag.textContent !== label) tag.textContent = label
    const top = y - tag.offsetHeight - 16
    const left = Math.min(innerWidth - tag.offsetWidth - 2, x + 13)
    tag.style.left = Math.max(2, left) + 'px'
    tag.style.top = (top < 2 ? y + 16 : top) + 'px'
  }

  function scroll(now) {
    frame = 0
    if (!edge) return
    if (now < last) {
      frame = requestAnimationFrame(scroll)
      return
    }
    const { region, position, speed } = edge
    const dt = Math.min(38, now - last)
    last = now
    region[position] += Math.sign(speed) * Math.max(1, Math.abs(speed) * dt * 0.54)
    aim()
  }

  function end(event) {
    if (event.pointerId != null && event.pointerId !== start.pointerId) return
    listeners.abort()
    if (!moving) return
    cancelAnimationFrame(frame)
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
