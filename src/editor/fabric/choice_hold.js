import { $$ } from './elements.js'
import { holdTime, pressLatch } from './input.js'

const target = (node) =>
  node?.closest?.('[data-model-choice]') ||
  node?.closest?.('.kf-option')?.querySelector('[data-model-choice]')

function compare(first, press) {
  const group = first.modelChoice.group
  const events = new AbortController()
  const options = { capture: true, signal: events.signal }
  let current
  const audition = group.begin(stop, press)

  function stop() {
    if (events.signal.aborted) return
    events.abort()
    current?.removeAttribute('data-heard')
    audition.finish()
  }

  function visit(button) {
    if (button === current || button?.modelChoice?.group !== group) return
    if (!button.isConnected) return stop()
    current?.removeAttribute('data-heard')
    current = button
    current.dataset.heard = ''
    audition.visit(button.modelChoice.kind)
  }

  window.addEventListener(
    'pointermove',
    (e) => {
      if (press.pointerId != null && e.pointerId !== press.pointerId) return
      visit(target(document.elementFromPoint(e.clientX, e.clientY)))
    },
    options
  )
  first.closest('dialog')?.addEventListener('close', stop, options)
  window.addEventListener('blur', stop, { signal: events.signal })

  if (press.type === 'keydown') {
    window.addEventListener(
      'keyup',
      (e) => {
        if (e.key.toLowerCase() === 'm') stop()
      },
      options
    )
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          return stop()
        }
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[e.key]
        if (!step) return
        e.preventDefault()
        e.stopPropagation()
        const buttons = $$('[data-model-choice]').filter(
          (b) => b.modelChoice.group === group && b.offsetWidth
        )
        const next = buttons[(buttons.indexOf(current) + buttons.length + step) % buttons.length]
        next?.focus()
        visit(next)
      },
      options
    )
  }
  visit(first)
  return stop
}

export function compareHovered(e) {
  if (
    e.key.toLowerCase() !== 'm' ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.isComposing ||
    e.defaultPrevented ||
    e.target.closest?.('input,textarea')
  )
    return
  const focus = target(e.target)
  const button =
    target($$('#instrument :hover').at(-1)) || (focus?.closest('dialog,[data-keyboard]') && focus)
  if (!button) return
  e.preventDefault()
  e.stopPropagation()
  if (!e.repeat) compare(button, e)
}

export function holdChoice(button, kind, group, tool) {
  button.dataset.modelChoice = kind
  button.modelChoice = { kind, group, tool }
  const { preview } = group
  if (preview) {
    for (const event of ['pointerenter', 'focus'])
      button.addEventListener(event, () => preview(kind))
    for (const event of ['pointerleave', 'blur']) button.addEventListener(event, () => preview())
    button.closest('dialog')?.addEventListener('close', () => preview(), { once: true })
  }
  let skip = false
  button.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary) return
    skip = false
    pressLatch(e, () => {
      let stop
      const timer = setTimeout(() => {
        if (button.isConnected) stop = compare(button, e)
      }, holdTime)
      return (tap) => {
        clearTimeout(timer)
        skip = !tap || !!stop
        stop?.()
      }
    })
  })
  button.addEventListener(
    'click',
    (e) => {
      if (skip && e.detail) e.stopImmediatePropagation()
    },
    true
  )
}

export function neighbour(button, node) {
  const other = target(node)
  return other?.modelChoice?.group === button.modelChoice.group ? other : null
}
