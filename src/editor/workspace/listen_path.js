import { $$ } from '../fabric/elements.js'
import { audioTypes } from '../model/patch.js'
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

function pointAt(target) {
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
  return { label, id: m.id, band: input ? 'input' : band || output }
}

// pointer capture stays with the original headphones. gaps between
// labels keep the last signal so crossing a long path doesn't chatter.
export function followPath(press, hear, cancel) {
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  let current
  let moved = false

  function visit(target) {
    const point = pointAt(target)
    if (!point) return false
    if (current?.label === point.label) return true
    if (current) {
      current.label.removeAttribute('data-heard')
      moved = true
    }
    current = point
    current.label.setAttribute('data-heard', '')
    hear(current.id, current.band)
    return true
  }
  function move(e) {
    if (press && press.pointerId !== e.pointerId) return
    visit(press ? document.elementFromPoint(e.clientX, e.clientY) : e.target)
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
