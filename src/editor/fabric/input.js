import { button } from './elements.js'
import { adjustment } from './adjustment.js'
import { holdMenu, openCommands, popup } from './menu.js'

const dragThreshold = 5
const field = (e) => ({ ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 })[e.key]
const enabled = (el) => el.getAttribute('aria-disabled') !== 'true'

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
for (const type of ['keydown', 'pointerdown', 'focusin', 'focusout']) {
  document.addEventListener(type, focusCue, true)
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
export function resetGesture(el, parameterAt) {
  let first, start, touch
  const cancel = () => {
    start = first = null
  }
  el.addEventListener('pointerdown', (e) => {
    touch = e.pointerType === 'touch'
    if (!touch || !e.isPrimary || e.button !== 0 || !enabled(el)) return cancel()
    start = e
  })
  function moved(e) {
    return Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) >= dragThreshold
  }
  el.addEventListener('pointermove', (e) => {
    if (start && moved(e)) cancel()
  })
  el.addEventListener('pointerup', (e) => {
    if (!start || start.pointerId !== e.pointerId) return
    if (moved(e) || e.timeStamp - start.timeStamp > 300) return cancel()
    const p = parameterAt(start)
    if (p && first?.p === p && start.timeStamp - first.time < 330) {
      cancel()
      p.reset()
    } else {
      first = { p, time: e.timeStamp }
      start = null
    }
  })
  el.addEventListener('pointercancel', cancel)
  el.addEventListener('dblclick', (e) => {
    if (!touch && enabled(el)) parameterAt(e)?.reset()
  })
}

// on a button, small movements still count as a click. once a drag has
// started, releasing it should never open the button's menu as well.
function valueDrag(el, { rail, horizontal = false, button = false }) {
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
    if (drag.touch) {
      const distance = Math.abs(horizontal ? dy : dx)
      drag.fine = distance >= (drag.fine ? 18 : 32)
    }
    let offset = horizontal ? dx : -dy
    if (!rail && !drag.touch) offset += dx * 0.4
    if (drag.touch || button)
      offset = Math.sign(offset) * Math.max(0, Math.abs(offset) - dragThreshold)
    const delta = offset - drag.offset
    drag.offset = offset
    drag.move(delta, drag.fine || e.shiftKey)
  }
  function keyDuringDrag(e) {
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
    drag = null
    el.removeAttribute('data-active')
    if (el.hasPointerCapture(id)) el.releasePointerCapture(id)
    window.removeEventListener('keydown', keyDuringDrag)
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
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      touch,
      wait: button || touch,
      offset: 0,
      move: adjustment(p, travel)
    }
    el.setAttribute('data-active', '')
    el.setPointerCapture(e.pointerId)
    window.addEventListener('keydown', keyDuringDrag)
    window.addEventListener('blur', el.cancel)
    if (touch) drag.hold = holdMenu(el, el.cancel)
    if (box && !touch && !e.shiftKey) {
      const pos = horizontal ? e.clientX - box.left : box.bottom - e.clientY
      const jump = pos - p.fraction() * travel
      if (Math.abs(jump) > dragThreshold) drag.move(jump)
    }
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

function editable(el, { rail, horizontal = false, disabled = false } = {}) {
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
  valueDrag(el, { rail, horizontal })
  resetGesture(el, () => p)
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

function entry(el, p = el.parameter) {
  const form = document.createElement('form')
  const input = document.createElement('input')
  const label = document.createElement('label')
  const alternate = p.alternate?.()
  const units = [p.unit, alternate?.unit, p.notes && 'note'].filter(Boolean)
  label.textContent = units.length > 1 ? p.name + ' · ' + units.join(' / ') : p.name
  input.setAttribute('aria-label', p.name)
  const initial = p.format()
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
    if (input.value === initial) {
      dialog.close()
      return
    }
    // keep the same reference pitch or decay if the note ends during entry.
    const v = p.parse(input.value, alternate)
    if (!Number.isFinite(v) || v < p.min || v > p.max) {
      input.setCustomValidity(p.format(p.min) + ' – ' + p.format(p.max))
      input.reportValidity()
      return
    }
    p.set(v)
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
