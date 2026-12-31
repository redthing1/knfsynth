import { $$ } from '../fabric/elements.js'
import { audioTypes, clamp } from '../model/patch.js'
import { get, hasBand } from './context.js'
import { names, subjectAt } from './subjects.js'
import { into } from './scroll.js'

const labels = [
  names,
  '[data-tap]',
  '[data-listen]',
  '[data-jump]',
  'button[data-lane]',
  'button[data-feed]',
  'button[data-join]',
  '.signal-label',
  '.path-name',
  '.feed-from',
  '.timeline-name > button.flat',
  '.pad-name'
].join(',')

export function listenLabel(label, source) {
  if (source) label.dataset.listen = source.id
  return label
}

// use the editor's ordinary selection, so the last thing heard is
// immediately ready to edit without writing into the drawing.
export function listenAcross(el, m, band, pick) {
  const multiple = Array.isArray(band)
  if (multiple) pick = { ...pick, outlets: band }
  let hover
  function enable(on) {
    el.classList.toggle('listen-across', on)
    if (on) {
      el.dataset.listen = m.id
      if (!multiple) el.dataset.band = band
    } else {
      delete el.dataset.listen
      delete el.dataset.band
      hover = null
    }
  }
  el.addEventListener('pointermove', ({ clientX, clientY }) => {
    hover = { clientX, clientY }
  })
  el.listenAt = (point = hover) => {
    if (Object.hasOwn(pick, 'value')) return pick
    if (!point) return { ...pick, value: pick.current() }
    const box = el.getBoundingClientRect()
    const x = clamp((point.clientX - box.left) / box.width)
    const y = clamp((point.clientY - box.top) / box.height)
    return { ...pick, value: pick.at(x, y) }
  }
  enable(true)
  return enable
}

function pointAt(target, position) {
  const label = target?.closest?.(labels)
  if (!label) return
  const { tap, listen, band, outlet } = label.dataset
  if (!tap && label.closest('dialog')) return
  const m = tap || listen ? get(tap || listen) : subjectAt(label).node
  if (!m || m.kind === 'wire') return
  if (!audioTypes.has(m.kind) && m.kind !== 'part' && m.kind !== 'pad') return

  // a name follows the signal to the next stage. an explicit tap
  // can still pick a wet return or one component of a source.
  // The output name returns to the processed mix. An explicit tap on
  // All parts listens to the sum before shared effects.
  if (m.kind === 'main' && !tap) return { label, id: '', band: '' }
  const input = label.matches('.split-in > .signal-label')
  const output = outlet && hasBand(m) ? outlet : ''
  const detail = label.listenAt?.(position)
  return {
    label,
    id: m.id,
    band: input ? 'input' : detail?.outlets?.[detail.value] || band || output,
    detail
  }
}

function adjacent({ label, id }, direction) {
  const wire = label.closest('.wire-path')
  const strip =
    wire ||
    label.closest('.desk-chain, .quick-flow, .path-chain, .stack-lines, .wire-empty') ||
    label.closest('.inline-send')
  if (!strip) return

  // The headphones and Raw can repeat a signal already named in the row.
  // Follow the actual signal order, wherever the gesture started.
  const steps = new Map()
  for (const node of $$(wire ? '[data-listen]' : labels, strip)) {
    if (!node.offsetWidth || node.classList.contains('path-gap')) continue
    const point = pointAt(node)
    if (!point) continue
    const key = wire ? point.id : node
    if (!steps.has(key)) steps.set(key, point)
  }
  const start = [...steps.keys()].indexOf(wire ? id : label)
  if (start >= 0) return { strip, next: [...steps.values()][start + direction] }
}

// pointer capture stays with the original headphones. gaps between
// labels keep the last signal so crossing a long path doesn't chatter.
export function followPath(press, hear, cancel) {
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  let current
  let moved = false

  function visit(point) {
    if (!point) return false
    if (current?.label === point.label && current.detail?.value === point.detail?.value) return true
    if (current) {
      current.label.removeAttribute('data-heard')
      moved = true
    }
    current = point
    current.label.dataset.heard = point.band
    hear(current.id, current.band, current.detail)
    return true
  }
  function move(e) {
    if (press && press.pointerId !== e.pointerId) return
    visit(pointAt(press ? document.elementFromPoint(e.clientX, e.clientY) : e.target, e))
  }

  function step(e) {
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (!direction) return
    // a graph can expose several signals at one pointer location. step
    // through the ones it shows, in display order, before leaving the graph.
    const detail = current?.detail
    const order = detail?.order?.() ?? detail?.outlets?.keys()
    if (order) {
      e.preventDefault()
      e.stopPropagation()
      const items = Array.from(order)
      const i = items.indexOf(detail.value)
      const value = items[i + direction]
      if (i < 0 || value === undefined) return
      const band = detail.outlets?.[value] ?? current.band
      visit({ ...current, band, detail: { ...detail, value } })
      detail.reveal?.(value)
      return
    }

    const path = current && adjacent(current, direction)
    if (!path) return
    e.preventDefault()
    e.stopPropagation()
    const { next, strip } = path
    if (!next) return
    visit(next)
    into(next.label, strip, 36)
    next.label.focus({ preventScroll: true })
  }

  if (press) visit(pointAt(press.currentTarget))
  else {
    const hover = $$('#instrument :hover').at(-1)
    if (!visit(pointAt(hover))) visit(pointAt(document.activeElement))
    window.addEventListener('focusin', (e) => visit(pointAt(e.target)), options)
    window.addEventListener('keydown', step, options)
    window.addEventListener('blur', cancel, { signal: controller.signal })
    window.addEventListener(
      'keyup',
      (e) => {
        if (e.key.toLowerCase() === 'm') cancel()
      },
      options
    )
  }
  window.addEventListener('pointermove', move, options)

  return () => {
    controller.abort()
    current?.label.removeAttribute('data-heard')
    return moved
  }
}
