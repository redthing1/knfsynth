import { available } from '../model/assignment.js'
import { blockedSources } from '../model/movements.js'
import { address, motionSource, spec, targetTypes, title } from '../model/patch.js'
import { captureDrag, dragged } from '../fabric/input.js'
import { $ } from '../fabric/elements.js'
import { editor, get, tint } from './context.js'
import { editorDrop } from './desk/board.js'
import { editorRegion } from './scroll.js'
import { insertDrop, showInsertTargets } from './insert_drop.js'
import { moveAudition } from './move_audition.js'

function modulationDrop(source, target, point) {
  const lane = target?.closest('[data-source-drop]')
  if (lane) return lane.sourceDrop(source)
  const element = target?.closest('[data-target],.plot,.plot-field')
  if (!element) return
  const field = element.fieldAt?.({ x: point.clientX, y: point.clientY })
  const path = element.dataset.target ?? (field?.node && address(field.node, field.key))
  if (!path) return

  const [to, key] = path.split('.')
  const m = get(to)
  const s = editor.session
  if (!targetTypes.has(m?.kind) || !spec(s.p, m, key)?.span || !available(s, m, key)) return
  if (blockedSources(s.p, m).has(source.id)) return
  return {
    element,
    side: element.dropSide?.(key),
    label: source.name + ' → ' + title(s.p, m, key),
    commit: () => editor.redraw.routes(element, { add: source.id, path })
  }
}

function edgeOf(target, x, y) {
  const region =
    target?.closest('[data-paths], .desk-chain, .map-parts, .path-scroll, .zone-list') ||
    (target?.closest('#editors') && editorRegion(target))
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
  const handle = start.target.closest('[data-source],[data-insert],[data-arrange]')
  if (!handle) return
  const mod = !!handle.dataset.source
  const arrange = !!handle.dataset.arrange
  const origin = get(handle.dataset.source || handle.dataset.insert || handle.dataset.arrange)
  const node = mod ? motionSource(origin) : origin
  if (!node) return
  const find = mod ? modulationDrop : arrange ? editorDrop : insertDrop
  const mode = mod ? 'assigning' : arrange ? 'arranging' : 'routing'
  const root = $('#instrument')
  const tag = $('#drag')
  const listeners = new AbortController()
  const options = { signal: listeners.signal }
  let moving = false
  let drop, pointer, edge, frame, last, preview

  function move(event) {
    if (event.pointerId !== start.pointerId) return
    if (!moving) {
      if (!dragged(start, event)) return
      if (!handle.isConnected) return listeners.abort()
      moving = true
      root.classList.add(mode)
      captureDrag(handle, event)
      if (mode === 'routing') {
        showInsertTargets(node, listeners.signal)
        preview = moveAudition(node, tag, listeners.signal, placeTag, event.shiftKey)
      }
      tag.textContent = node.name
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

    const candidate = find(node, target, pointer, drop)
    if (candidate !== drop) {
      if (drop) delete drop.element.dataset.drop
      drop = candidate
      if (drop) drop.element.dataset.drop = drop.side || 'into'
      preview?.aim(drop)
    }
    if (!preview) {
      const label = drop?.label || node.name
      if (tag.textContent !== label) tag.textContent = label
    }
    placeTag()
  }

  function placeTag() {
    const { clientX: x, clientY: y } = pointer
    const height = tag.offsetHeight
    let top = y - height - 16
    if (top < 2) top = y + 16
    if (mod && drop?.side) {
      // leave both halves of the graph visible while choosing an axis.
      const bounds = drop.element.getBoundingClientRect()
      if (bounds.top > height + 8) top = bounds.top - height - 6
      else if (bounds.bottom + height + 8 < innerHeight) top = bounds.bottom + 6
    }
    const rail = mode === 'routing' && drop?.element.closest('.signal-path')
    const edge = rail?.getBoundingClientRect().right
    const room = innerWidth - tag.offsetWidth - 2
    const left = edge && edge + 6 < room ? edge + 6 : Math.min(room, x + 13)
    if (edge && left > edge) top = Math.max(2, y - height / 2)
    tag.style.left = Math.max(2, left) + 'px'
    tag.style.top = top + 'px'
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
    if (event.type === 'pointerup' && get(node.id) === origin && drop?.element.isConnected) {
      // a redraw must not redirect the drag to a different control.
      const target = document.elementFromPoint(event.clientX, event.clientY)
      const final = find(node, target, event)
      if (handle.isConnected && final?.element === drop.element) final.commit()
    }
    preview?.finish()
  }
  window.addEventListener('pointermove', move, options)
  const capture = { ...options, capture: true }
  window.addEventListener('scroll', () => moving && aim(), capture)
  for (const name of ['pointerup', 'pointercancel', 'blur'])
    window.addEventListener(name, end, options)
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || !moving) return
      event.preventDefault()
      if (handle.hasPointerCapture(start.pointerId)) handle.releasePointerCapture(start.pointerId)
      end(event)
    },
    capture
  )
}
