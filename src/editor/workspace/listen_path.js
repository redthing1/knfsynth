import { $$ } from '../fabric/elements.js'
import { audioTypes, clamp } from '../model/patch.js'
import { get, hasBand } from './context.js'
import { names, subjectAt } from './subjects.js'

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
export function listenAcross(el, m, band, { at, current, select }) {
  el.dataset.listen = m.id
  el.dataset.band = band
  el.classList.add('listen-across')
  let hover
  el.addEventListener('pointermove', (e) => (hover = e.clientX))
  el.listenAt = (x = hover) => {
    if (x == null) return { current, select, value: current() }
    const box = el.getBoundingClientRect()
    return { current, select, value: at(clamp((x - box.left) / box.width)) }
  }
}

function pointAt(target, x) {
  const label = target?.closest?.(labels)
  if (!label) return
  const { tap, listen, band, outlet } = label.dataset
  if (!tap && label.closest('dialog')) return
  const m = tap || listen ? get(tap || listen) : subjectAt(label).node
  if (!m || m.kind === 'wire') return
  if (!audioTypes.has(m.kind) && m.kind !== 'part' && m.kind !== 'pad') return

  // a name follows the signal to the next stage. an explicit tap
  // can still pick a wet return or one component of a source.
  if (m.kind === 'main') return { label, id: '', band: '' }
  const input = label.matches('.split-in > .signal-label')
  const output = outlet && hasBand(m) ? outlet : ''
  return { label, id: m.id, band: input ? 'input' : band || output, detail: label.listenAt?.(x) }
}

// pointer capture stays with the original headphones. gaps between
// labels keep the last signal so crossing a long path doesn't chatter.
export function followPath(press, hear, cancel) {
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  let current
  let moved = false

  function visit(target, x) {
    const point = pointAt(target, x)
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
    visit(press ? document.elementFromPoint(e.clientX, e.clientY) : e.target, e.clientX)
  }

  if (press) visit(press.currentTarget)
  else {
    const hover = $$('#instrument :hover').at(-1)
    if (!visit(hover)) visit(document.activeElement)
    window.addEventListener('focusin', (e) => visit(e.target), options)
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
