import { $$ } from './elements.js'
import { onHold } from './input.js'

function target(node) {
  const button = node?.closest?.('[data-model-choice],[data-compare-alias]')
  return (
    button?.compareAlias ||
    button ||
    node?.closest?.('.kf-option')?.querySelector('[data-model-choice]')
  )
}

// the name and its listen button share a single keyboard stop during comparison.
export function compareAlias(name, button) {
  name.dataset.compareAlias = ''
  name.compareAlias = button
  onHold(name, (_, press) => compare(button, press))
}

function pressTarget(node) {
  return target(node) || node?.closest?.('[data-compare-select]')
}

function compare(trigger, press) {
  // a closed picker lends the gesture its real list, including option order.
  const list = trigger.openChoices?.()
  const first = list?.querySelector('[aria-selected="true"]') || trigger
  if (!first.modelChoice) return list?.close()
  const group = first.modelChoice.group
  const events = new AbortController()
  const options = { capture: true, signal: events.signal }
  const original = group.original?.()
  let current, heard, marked
  let back = false
  const audition = group.begin(stop, press)

  function stop(event) {
    if (events.signal.aborted) return
    events.abort()
    marked?.removeAttribute('data-heard')
    audition.finish()
    // a click in the list must reach its row before the dialog closes.
    if (list && !(event?.type === 'pointerdown' && list.contains(event.target))) list.close()
  }

  const choices = () =>
    $$('[data-model-choice]').filter(
      (b) => b.modelChoice.group === group && !b.disabled && b.offsetWidth
    )

  function listen() {
    const kind = back ? original : current.modelChoice.kind
    if (heard === kind) return
    marked?.removeAttribute('data-heard')
    heard = kind
    marked = back ? choices().find((b) => b.modelChoice.kind === kind) : current
    if (marked) marked.dataset.heard = ''
    audition.visit(kind)
  }

  function visit(button) {
    if (button === current || button?.disabled || button?.modelChoice?.group !== group) return
    if (!button.isConnected) return stop()
    current = button
    // Enter should keep the row under the pointer, even if the last
    // arrow key left focus on a different choice.
    if (press.type === 'keydown' && original != null) button.focus({ preventScroll: true })
    listen()
  }

  if (original != null) {
    const revert = (e) => {
      if (e.key !== 'Shift' || e.repeat) return
      back = e.type === 'keydown'
      listen()
    }
    window.addEventListener('keydown', revert, options)
    window.addEventListener('keyup', revert, options)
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
    // choosing while listening hands the pointer back to the editor.
    window.addEventListener('pointerdown', stop, options)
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
        if (e.key === 'Escape' || (e.key === 'Enter' && back)) {
          e.preventDefault()
          e.stopPropagation()
          return stop()
        }
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[e.key]
        if (!step) return
        e.preventDefault()
        e.stopPropagation()
        const buttons = choices()
        if (!buttons.length) return stop()
        const next = buttons[(buttons.indexOf(current) + buttons.length + step) % buttons.length]
        next.focus()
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
  const focus = pressTarget(e.target)
  const button =
    pressTarget($$('#instrument :hover').at(-1)) ||
    (focus?.closest('dialog,[data-keyboard]') && focus)
  if (!button || button.disabled) return
  e.preventDefault()
  e.stopPropagation()
  if (!e.repeat) compare(button, e)
}

export function compareChoice(button, kind, group, tool) {
  button.dataset.modelChoice = kind
  button.modelChoice = { kind, group, tool }
  const { preview } = group
  if (preview) {
    // releasing pointer capture can send a fresh enter at the end of a drag.
    // wait for a real move before drawing another alternative.
    let hovering = false
    button.addEventListener('pointermove', (event) => {
      if (hovering || event.buttons || event.pointerType === 'touch') return
      hovering = true
      preview(kind)
    })
    button.addEventListener('focus', () => preview(kind))
    button.addEventListener('pointerleave', () => {
      hovering = false
      preview()
    })
    button.addEventListener('blur', () => preview())
    button.closest('dialog')?.addEventListener('close', () => preview(), { once: true })
  }
}

export function holdChoice(button, kind, group, tool) {
  compareChoice(button, kind, group, tool)
  onHold(button, compare)
}

export function holdSelect(button, open) {
  button.dataset.compareSelect = ''
  button.openChoices = open
  button.title += ' · Hold or M to compare · Shift for original'
  onHold(button, compare)
}

export function neighbour(button, node) {
  const other = target(node)
  return other?.modelChoice?.group === button.modelChoice.group ? other : null
}
