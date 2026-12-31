import { button, row, span } from './elements.js'
import { adjustment, fineTouch } from './adjustment.js'
import { holdMenu, openCommands, popup } from './menu.js'

const dragThreshold = 5
export const holdTime = 240
export const dragged = (start, event) =>
  Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) >= dragThreshold
const field = (e) => ({ ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 })[e.key]
const enabled = (el) => el.getAttribute('aria-disabled') !== 'true'

// After a fast drag a browser can treat the next tap as stopping a fling.
// Keep native scrolling everywhere outside the captured control.
export function captureDrag(el, e) {
  el.setPointerCapture(e.pointerId)
  if (e.pointerType !== 'touch') return
  function move(event) {
    if (event.cancelable) event.preventDefault()
  }
  function end(event) {
    if (event.pointerId !== e.pointerId) return
    el.removeEventListener('touchmove', move)
    el.removeEventListener('lostpointercapture', end)
  }
  el.addEventListener('touchmove', move, { passive: false })
  el.addEventListener('lostpointercapture', end)
}

// Start on contact. A quick tap latches, a hold or cancellation releases.
export function pressLatch(e, start) {
  if (e.button !== 0 || e.ctrlKey) return
  const button = e.currentTarget
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  function end(event) {
    if (controller.signal.aborted) return
    if (event?.pointerId != null && event.pointerId !== e.pointerId) return
    controller.abort()
    finish(
      event?.type === 'pointerup' &&
        event.timeStamp - e.timeStamp < holdTime &&
        button.contains(document.elementFromPoint(event.clientX, event.clientY))
    )
  }
  for (const name of ['pointerup', 'pointercancel']) window.addEventListener(name, end, options)
  window.addEventListener('blur', end, { signal: controller.signal })
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      end()
    },
    options
  )
  button.addEventListener('lostpointercapture', end, options)
  button.setPointerCapture(e.pointerId)
  const finish = start(end)
}

export function onHold(button, start) {
  let skip = false,
    stop
  // keep swipes free to scroll until the hold starts.
  button.addEventListener(
    'touchmove',
    (e) => {
      if (stop && e.cancelable) e.preventDefault()
    },
    { passive: false }
  )
  button.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || button.disabled) return
    skip = false
    pressLatch(e, (cancel) => {
      // a drag can move a module or assign a source.
      const timer = setTimeout(() => {
        if (button.isConnected && !button.disabled) stop = start(button, e, cancel)
      }, holdTime)
      function move(event) {
        if (event.pointerId !== e.pointerId) return
        if (stop) event.stopPropagation()
        else if (dragged(e, event)) clearTimeout(timer)
      }
      button.addEventListener('pointermove', move)
      return (tap) => {
        button.removeEventListener('pointermove', move)
        clearTimeout(timer)
        skip = !tap || !!stop
        stop?.()
        stop = null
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

// A browser can keep :focus-visible on a second click, or omit it when a
// dialog hands focus back. Track the last input across those handoffs. Only
// Fabric controls get a marker and the browser still owns focus and Tab.
let keyboard
function focusCue(e) {
  if (e.type === 'keydown') {
    if (e.ctrlKey || e.altKey || e.metaKey || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key))
      return
    keyboard = true
  } else if (e.type === 'pointerdown') keyboard = false
  const el = e.target.closest?.('.knf :is(.kf-btn,.kf-edit)')
  if (el)
    el.toggleAttribute(
      'data-keyboard',
      e.type !== 'focusout' && (keyboard ?? el.matches(':focus-visible'))
    )
}
export function trackFocus() {
  for (const type of ['keydown', 'pointerdown', 'focusin', 'focusout']) {
    document.addEventListener(type, focusCue, true)
  }
}

function valueShortcut(e, el) {
  if (!e.altKey && !e.metaKey) return false

  // the pointer's default focus change would steal focus from the new input.
  e.preventDefault()
  if (e.altKey) entry(el)
  else el.parameter.reset()
  return true
}

// Touch browsers can omit dblclick or send it after the second tap.
// A plot may have several handles, so match the parameter too.
// A tap that paints immediately needs a checkpoint for Undo. Detect
// its second press before the stroke commits, including on desktop.
export function resetGesture(el, parameterAt, checkpoint) {
  let first, start, touch
  const cancel = () => {
    start = first = null
  }
  el.addEventListener('pointerdown', (e) => {
    touch = e.pointerType === 'touch'
    if ((!touch && !checkpoint) || !e.isPrimary || e.button !== 0 || !enabled(el)) return cancel()
    start = e
  })
  el.addEventListener('pointermove', (e) => {
    if (start && dragged(start, e)) cancel()
  })
  el.addEventListener('pointerup', (e) => {
    if (!start || start.pointerId !== e.pointerId) return
    if (dragged(start, e) || e.timeStamp - start.timeStamp > 300) return cancel()
    const p = parameterAt(start)
    if (
      p &&
      first?.p === p &&
      start.timeStamp - first.time < 330 &&
      first.type === start.pointerType &&
      Math.hypot(first.x - start.clientX, first.y - start.clientY) < 20
    ) {
      const before = first.before
      cancel()
      p.reset(before)
    } else {
      first = {
        p,
        time: e.timeStamp,
        type: start.pointerType,
        x: start.clientX,
        y: start.clientY,
        before: checkpoint?.()
      }
      start = null
    }
  })
  el.addEventListener('pointercancel', cancel)
  if (checkpoint) return
  el.addEventListener('dblclick', (e) => {
    if (!touch && enabled(el)) parameterAt(e)?.reset()
  })
}

// Anchor once, clear of a fingertip. No layout reads as the value changes.
function valueGuide(el, touch, horizontal) {
  const p = el.parameter
  const value = span('reading')
  const before = span('')
  const after = span('')
  const cue = span('precision', touch ? (horizontal ? '↕ Fine' : '↔ Fine') : 'Shift · Fine')
  const guide = row('kf-guide', p.stops && before, value, p.stops && after, cue)
  guide.setAttribute('aria-hidden', 'true')
  const box = el.getBoundingClientRect()
  const x = box.left + box.width / 2
  const y = box.top + box.height / 2
  const gap = touch ? 50 : 10
  if (horizontal || !touch || innerWidth < 600) {
    guide.style.left = Math.max(114, Math.min(innerWidth - 114, x)) + 'px'
    guide.style.transform = 'translateX(-50%)'
    if (box.top < gap + 40) guide.style.top = box.bottom + gap + 'px'
    else guide.style.bottom = innerHeight - box.top + gap + 'px'
  } else {
    guide.style.top = Math.max(22, Math.min(innerHeight - 22, y)) + 'px'
    guide.style.transform = 'translateY(-50%)'
    if (x < innerWidth / 2) guide.style.left = box.right + gap + 'px'
    else guide.style.right = innerWidth - box.left + gap + 'px'
  }
  el.closest('dialog[open], .knf').append(guide)
  let last, precise
  function paint(fine, stops) {
    if (last === p.value && precise === fine) return
    last = p.value
    precise = fine
    cue.toggleAttribute('data-active', fine)
    value.textContent = p.format(last, fine)
    if (p.stops) {
      const lower = p.neighbour(-1, stops)
      const higher = p.neighbour(1, stops)
      before.textContent = lower == null ? '' : p.format(lower)
      after.textContent = higher == null ? '' : p.format(higher)
    }
  }
  return { paint, remove: () => guide.remove() }
}

// on a button, small movements still count as a click. once a drag has
// started, releasing it should never open the button's menu as well.
function valueDrag(el, { rail, relative, horizontal = false, button = false, seek = false }) {
  const p = el.parameter
  let drag = null
  let consume = false
  if (button) {
    el.addEventListener(
      'click',
      (e) => {
        if (!consume || !e.detail) return
        e.preventDefault()
        e.stopImmediatePropagation()
      },
      true
    )
  }
  function adjust(delta, shift) {
    const fine = drag.fine || shift
    const stops = drag.move(delta, fine)
    drag?.guide?.paint(fine, stops)
  }
  function move(e) {
    if (drag?.id !== e.pointerId) return
    const dx = e.clientX - drag.x
    const dy = e.clientY - drag.y
    if (drag.wait) {
      if (Math.hypot(dx, dy) < dragThreshold) return
      clearTimeout(drag.hold)
      drag.wait = false
      consume = true
    }
    if (drag.touch) drag.fine = fineTouch(horizontal ? dy : dx, drag.fine)
    let offset = horizontal ? dx : -dy
    if (!rail && !drag.touch) offset += dx * 0.4
    if (drag.relative) offset = Math.sign(offset) * Math.max(0, Math.abs(offset) - dragThreshold)
    const delta = offset - drag.offset
    drag.offset = offset
    if (!drag.guide && (delta || drag.fine)) drag.guide = valueGuide(el, drag.touch, horizontal)
    adjust(delta, e.shiftKey)
  }
  function keyDuringDrag(e) {
    if (e.key === 'Shift') adjust(0, e.shiftKey)
    if (e.key === 'Escape') {
      el.cancel()
      e.preventDefault()
    }
  }
  function finish(cancel) {
    if (!drag) return
    const { id } = drag
    if (cancel) consume = true
    clearTimeout(drag.hold)
    drag.guide?.remove()
    drag = null
    el.removeAttribute('data-active')
    if (el.hasPointerCapture(id)) el.releasePointerCapture(id)
    window.removeEventListener('keydown', keyDuringDrag)
    window.removeEventListener('keyup', keyDuringDrag)
    window.removeEventListener('blur', el.cancel)
    p.end(cancel)
  }
  el.cancel = () => finish(true)
  el.addEventListener('pointerdown', (e) => {
    if (!enabled(el) || e.button !== 0 || e.ctrlKey || drag || p.editing) return
    consume = valueShortcut(e, el)
    if (consume) return
    p.begin()
    const touch = e.pointerType === 'touch'
    const box = rail?.getBoundingClientRect()
    const travel = horizontal ? box?.width : box?.height
    const direct = box && !relative && !e.shiftKey
    const pos = direct && (horizontal ? e.clientX - box.left : box.bottom - e.clientY)
    const jump = direct && pos - p.fraction() * travel
    // After a deliberate drag, keep a grabbed thumb under the finger all
    // the way to the ends. A swipe elsewhere on a touch rail stays relative.
    const grab = direct && !seek && Math.abs(jump) <= dragThreshold
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      touch,
      wait: button || touch,
      offset: 0,
      relative: button || (touch && !seek && !grab),
      move: adjustment(p, travel, grab ? pos : undefined)
    }
    el.setAttribute('data-active', '')
    captureDrag(el, e)
    window.addEventListener('keydown', keyDuringDrag)
    window.addEventListener('keyup', keyDuringDrag)
    window.addEventListener('blur', el.cancel)
    if (touch) drag.hold = holdMenu(el, el.cancel)
    if (direct && !grab && (!touch || seek)) drag.move(jump)
  })
  el.addEventListener('pointermove', move)
  el.addEventListener('pointerup', (e) => {
    if (drag?.id === e.pointerId) {
      move(e)
      finish(false)
    }
  })
  for (const event of ['lostpointercapture', 'pointercancel']) {
    el.addEventListener(event, (e) => {
      if (e.pointerId === drag?.id) el.cancel()
    })
  }
}

export function adjustable(button, parameter) {
  button.classList.add('kf-adjust')
  button.parameter = parameter
  valueDrag(button, { button: true })
  return button
}

function editable(
  el,
  { rail, relative, horizontal = false, disabled = false, seek = false, pointer = true } = {}
) {
  const p = el.parameter
  const draw = el.paint
  el.paint = () => {
    draw()
    el.setAttribute('aria-valuenow', p.value)
    el.setAttribute('aria-valuetext', p.format())
  }
  el.classList.add('kf-edit')
  el.tabIndex = disabled ? -1 : 0
  el.setAttribute('role', 'slider')
  el.setAttribute('aria-disabled', disabled)
  el.setAttribute('aria-label', p.name)
  el.setAttribute('aria-orientation', horizontal ? 'horizontal' : 'vertical')
  el.setAttribute('aria-valuemin', p.min)
  el.setAttribute('aria-valuemax', p.max)
  if (pointer) {
    valueDrag(el, { rail, relative, horizontal, seek })
    if (!seek) resetGesture(el, () => p)
  }
  el.addEventListener('keydown', (e) => {
    if (!enabled(el) || p.editing || e.ctrlKey || e.metaKey || e.altKey) return
    if (field(e)) p.nudge(field(e), e.shiftKey)
    else if (e.key === 'Home') p.set(p.min)
    else if (e.key === 'End') p.set(p.max)
    else if (e.key === 'Enter') entry(el)
    else return
    e.preventDefault()
  })
  return el
}

function entry(el, p = el.parameter, confirm) {
  const form = document.createElement('form')
  const input = document.createElement('input')
  const label = document.createElement('label')
  const alternate = p.alternate?.()
  const units = [p.unit, alternate?.unit, p.notes && 'note'].filter(Boolean)
  label.textContent = units.length > 1 ? p.name + ' · ' + units.join(' / ') : p.name
  input.setAttribute('aria-label', p.name)
  const initial = p.format(p.value, true)
  input.value = initial
  input.autocomplete = 'off'
  input.inputMode = p.inputMode
  input.spellcheck = false
  label.append(input)
  const apply = button('Set', { icon: 'check' })
  apply.type = 'submit'
  form.append(label, apply)
  const dialog = popup(el, p.name, form)
  input.focus()
  input.select()
  input.oninput = () => input.setCustomValidity('')
  form.onsubmit = (e) => {
    e.preventDefault()
    // keep the same reference pitch or decay if the note ends during entry.
    const v = input.value === initial ? p.value : p.parse(input.value, alternate)
    if (!Number.isFinite(v) || v < p.min || v > p.max) {
      input.setCustomValidity(p.format(p.min) + ' – ' + p.format(p.max))
      input.reportValidity()
      return
    }
    p.set(v)
    confirm?.(p.value)
    dialog.close()
  }
}

function valueMenu(node, more = [], point, plotted) {
  const p = plotted ?? node.parameter
  if (!enabled(node) || p.editing) return
  const label = plotted ? p.name : 'Enter value'
  return openCommands(
    node,
    p.name,
    [
      ...(p.options || node.classList.contains('kf-flag')
        ? []
        : [{ name: label + '…', hint: p.format(), action: () => entry(node, p) }]),
      { name: 'Reset', hint: p.format(p.home), action: () => p.reset() },
      ...more
    ],
    point
  )
}

export { editable, entry, valueShortcut, valueMenu }
