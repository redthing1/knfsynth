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

// pointer capture stays with the original headphones. gaps between
// labels keep the last signal so crossing a long path doesn't chatter.
export function followPath(press, hear, cancel) {
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  let current
  let moved = false

  function visit(target, position) {
    const point = pointAt(target, position)
    if (!point) return false
    if (current?.label === point.label && current.detail?.value === point.detail?.value) return true
    if (current) {
      current.label.removeAttribute('data-heard')
      moved = true
    }
    current = point
    current.label.setAttribute('data-heard', '')
    hear(current.id, current.band, current.detail)
    return true
  }
  function move(e) {
    if (press && press.pointerId !== e.pointerId) return
    visit(press ? document.elementFromPoint(e.clientX, e.clientY) : e.target, e)
  }

  function step(e) {
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (!direction) return
    const strip =
      current?.label.closest('.desk-chain, .quick-flow, .path-chain') ||
      current?.label.closest('.inline-send')
    if (!strip) return

    // Match the signal names under the pointer. Skip the knobs, gaps and menus
    // between them, keeping the next audible stage in sight as the strip scrolls.
    const steps = $$(labels, strip).filter(
      (node) =>
        node === current.label ||
        (node.offsetWidth && !node.classList.contains('path-gap') && pointAt(node))
    )
    const start = steps.indexOf(current.label)
    if (start < 0) return
    e.preventDefault()
    e.stopPropagation()
    const next = steps[start + direction]
    if (!next) return
    visit(next)
    into(next, strip, 36)
    next.focus({ preventScroll: true })
  }

  if (press) visit(press.currentTarget)
  else {
    const hover = $$('#instrument :hover').at(-1)
    if (!visit(hover)) visit(document.activeElement)
    window.addEventListener('focusin', (e) => visit(e.target), options)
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
