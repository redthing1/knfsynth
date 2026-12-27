;(function (K) {
  'use strict'
  const clamp = (x) => Math.min(1, Math.max(0, x))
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

  function editable(el, { rail, horizontal = false, disabled = false } = {}) {
    const p = el.parameter
    const draw = el.paint
    let drag = null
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
    function move(e) {
      if (drag?.id !== e.pointerId) return
      const dx = e.clientX - drag.x,
        dy = e.clientY - drag.y
      const amount = rail ? (horizontal ? dx : -dy) : dx * 0.4 - dy
      drag.f = clamp(drag.f + (amount / drag.travel) * (e.shiftKey ? 0.1 : 1))
      drag.x = e.clientX
      drag.y = e.clientY
      p.set(p.at(drag.f))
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
      drag = null
      el.removeAttribute('data-active')
      if (el.hasPointerCapture(id)) el.releasePointerCapture(id)
      window.removeEventListener('keydown', keyDuringDrag)
      window.removeEventListener('blur', el.cancel)
      p.end(cancel)
    }
    el.cancel = () => finish(true)
    el.addEventListener('pointerdown', (e) => {
      if (!enabled(el) || e.button !== 0 || drag || p.editing) return
      if (e.altKey) {
        e.preventDefault()
        entry(el)
        return
      }
      if (e.ctrlKey || e.metaKey) {
        p.reset()
        return
      }
      p.begin()
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, f: p.fraction(), travel: 128 }
      el.setAttribute('data-active', '')
      el.setPointerCapture(e.pointerId)
      window.addEventListener('keydown', keyDuringDrag)
      window.addEventListener('blur', el.cancel)
      if (rail) {
        const box = rail.getBoundingClientRect()
        drag.travel = horizontal ? box.width : box.height
        const pos = (horizontal ? e.clientX - box.left : box.bottom - e.clientY) / drag.travel
        if (Math.abs(pos - drag.f) * drag.travel > 5 && !e.shiftKey) {
          drag.f = clamp(pos)
          p.set(p.at(drag.f))
        }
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
    el.addEventListener('dblclick', () => {
      if (enabled(el)) p.reset()
    })
    el.addEventListener('contextmenu', (e) => {
      if (!enabled(el) || p.editing) return
      e.preventDefault()
      entry(el)
    })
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

  // Native top-layer dialogs escape clipping and inherit the local skin.
  function popup(anchor, title, child) {
    const dialog = document.createElement('dialog')
    dialog.className = 'kf-popup'
    dialog.setAttribute('aria-label', title)
    dialog.append(child)
    anchor.closest('.knf').append(dialog)
    dialog.addEventListener('close', () => {
      dialog.remove()
      if (anchor.hasAttribute('aria-expanded')) anchor.setAttribute('aria-expanded', 'false')
      if (anchor.isConnected) anchor.focus({ preventScroll: true })
    })
    dialog.addEventListener('pointerdown', (e) => {
      if (e.target === dialog) dialog.close()
    })
    dialog.showModal()
    const b = anchor.getBoundingClientRect()
    const x = Math.min(innerWidth - dialog.offsetWidth - 6, b.left)
    const y =
      b.bottom + 4 + dialog.offsetHeight <= innerHeight
        ? b.bottom + 4
        : b.top - dialog.offsetHeight - 4
    dialog.style.left = Math.max(6, x) + 'px'
    dialog.style.top = Math.max(6, y) + 'px'
    return dialog
  }

  function entry(el) {
    const p = el.parameter
    const form = document.createElement('form')
    const input = document.createElement('input')
    const label = document.createElement('label')
    label.textContent = p.name
    input.setAttribute('aria-label', p.name)
    const initial = p.format()
    input.value = initial
    input.autocomplete = 'off'
    input.inputMode = 'decimal'
    label.append(input)
    const apply = K.button('Set', { icon: 'check' })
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
      const v = p.parse(input.value)
      if (!Number.isFinite(v) || v < p.min || v > p.max) {
        input.setCustomValidity(p.format(p.min) + ' – ' + p.format(p.max))
        input.reportValidity()
        return
      }
      p.set(v)
      dialog.close()
    }
  }

  function openMenu(anchor, name, options, selected, choose) {
    const commands = selected == null
    const list = document.createElement('div')
    list.setAttribute('role', commands ? 'menu' : 'listbox')
    list.setAttribute('aria-label', name)
    const items = options.map(({ name, icon }, i) => {
      const b = K.button(name, {
        text: name,
        icon,
        style: 'menu-item',
        action: () => {
          dialog.close()
          choose(i)
        }
      })
      b.tabIndex = i === (selected ?? 0) ? 0 : -1
      b.setAttribute('role', commands ? 'menuitem' : 'option')
      if (!commands) b.setAttribute('aria-selected', i === selected)
      list.append(b)
      return b
    })
    anchor.setAttribute('aria-expanded', 'true')
    const dialog = popup(anchor, name, list)
    items[selected ?? 0].focus()
    list.addEventListener('keydown', (e) => {
      const delta = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key]
      const index = items.indexOf(document.activeElement)
      if (delta) items[(index + delta + items.length) % items.length].focus()
      else if (e.key === 'Home') items[0].focus()
      else if (e.key === 'End') items.at(-1).focus()
      else return
      e.preventDefault()
    })
  }
  Object.assign(K, { editable, entry, openMenu })
})((globalThis.KNF ||= {}))
