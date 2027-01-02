import { el, span, row, button, glyph, label } from './elements.js'
import { dial } from './indicator.js'
import { editable, pressLatch, trackFocus } from './input.js'
import { openCommands, openMenu } from './menu.js'

export function installControls() {
  // A view subscribes only while connected. Moving or removing an editor does
  // not leave the parameter holding references to obsolete DOM fragments.
  class Binding extends HTMLElement {
    connectedCallback() {
      this.unwatch = this.parameter.watch(this.paint)
    }
    disconnectedCallback() {
      this.cancel?.()
      this.unwatch?.()
    }
  }
  customElements.define('knf-bind', Binding)
  trackFocus()
}

function bind(param, cls, paint, ...children) {
  const view = el('knf-bind', cls, ...children)
  view.parameter = param
  view.paint = () => paint(view, param)
  return view
}

// A column shares a drawing gesture with its neighbours, but keeps
// the normal keyboard and numeric entry for its own parameter.
export function plotColumn(param) {
  return editable(
    bind(param, 'plot-column', () => {}),
    { pointer: false }
  )
}

function knob(
  param,
  {
    face = 'dark',
    small = false,
    caption = param.name,
    accent,
    origin = param.min < 0 && param.max > 0 ? param.fraction(0) : 0,
    disabled = false
  } = {}
) {
  const meter = dial(face, origin, accent)
  const disc = span('kf-dial', meter.svg)
  const cls = ['kf-knob', face, accent && 'accent', small && 'small', !caption && 'bare']
    .filter(Boolean)
    .join(' ')
  const view = bind(
    param,
    cls,
    (_, p) => meter.paint(p.fraction()),
    disc,
    caption && label(caption)
  )
  return editable(view, { disabled })
}

function fader(
  param,
  {
    horizontal = false,
    caption = horizontal ? '' : param.name,
    length,
    disabled = false,
    relative = false
  } = {}
) {
  const rail = span('kf-rail')
  const cls = 'kf-fader' + (horizontal ? ' horizontal' : '')
  const view = bind(
    param,
    cls,
    (view, p) => {
      view.style.setProperty('--kf-pos', p.fraction() * 100 + '%')
    },
    rail,
    caption && label(caption)
  )
  if (length) view.style.setProperty('--knf-rail-size', length + 'px')
  return editable(view, { rail, relative, horizontal, disabled })
}

function steps(param, { stacked = false, disabled = false } = {}) {
  return span(
    'kf-steps' + (stacked ? ' stacked' : ''),
    ...[1, -1].map((dir) =>
      button((dir > 0 ? 'Increase ' : 'Decrease ') + param.name, {
        style: 'step',
        icon: dir > 0 ? 'up' : 'down',
        disabled,
        action: (e) => param.nudge(dir, e.shiftKey)
      })
    )
  )
}

function number(
  param,
  { arrows = false, format, horizontal = false, disabled = false, pointer = true } = {}
) {
  const view = bind(param, 'kf-number', (view, p) => {
    view.textContent = format ? format(p.value) : p.compact()
  })
  editable(view, { disabled, pointer, horizontal, rail: horizontal ? view : null })
  return arrows ? row('', view, steps(param, { stacked: true, disabled })) : view
}

function select(param, { arrows = true, icon, disabled = false, inspect, pick, openList } = {}) {
  const value = span('kf-selection')
  const b = button(param.name, { text: ' ', style: 'select', disabled })
  b.replaceChildren(...(icon ? [glyph(icon)] : []), value)
  b.setAttribute('aria-haspopup', 'listbox')
  b.setAttribute('aria-expanded', 'false')
  const choose = (value) => (pick ? pick(value, b) : param.set(value))
  function open() {
    const entries = param.order.map((i) => param.options[i])
    if (openList) return openList(b, entries, (i) => choose(param.order[i]))
    const dialog = openMenu(b, param.name, entries, param.order.indexOf(param.value), (i) =>
      choose(param.order[i])
    )
    if (inspect && dialog) {
      dialog.querySelectorAll('[role=option]').forEach((item, i) => {
        inspect(item, param.order[i])
      })
    }
    return dialog
  }
  b.addEventListener('click', open)
  inspect?.picker?.(b, open)
  b.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      choose(param.nextOption(e.key === 'ArrowDown' ? 1 : -1))
      e.preventDefault()
    }
  })
  return bind(
    param,
    'kf-select',
    (view, p) => {
      value.textContent = p.format()
      b.setAttribute('aria-label', p.name + ', ' + p.format())
    },
    b,
    arrows && steps(param, { disabled })
  )
}

function menu(name, list, text = '', style = 'key', glyph) {
  const b = button(name, {
    text,
    style: text ? style : 'icon ' + style,
    icon: glyph || (text ? '' : 'dots'),
    action: () => {
      const items = typeof list === 'function' ? list() : list
      openCommands(b, name, items)
    }
  })
  b.setAttribute('aria-haspopup', 'menu')
  b.setAttribute('aria-expanded', 'false')
  b.title = name
  return b
}

function toggle(param, { text, icon, style = 'key', disabled = false, compare } = {}) {
  const next = () => (param.value === param.min ? param.max : param.min)
  const b = button(param.name, {
    text,
    icon,
    style,
    disabled,
    action: (e) => {
      if (!compare || e.detail === 0) param.set(next())
    }
  })
  const show = (value) => b.setAttribute('aria-pressed', value !== param.min)
  const view = bind(param, 'kf-flag', () => show(param.value), b)
  if (compare) {
    b.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary) return
      pressLatch(e, (cancel) => {
        const value = next()
        const release = compare(value)
        view.cancel = cancel
        show(value)
        return (keep) => {
          view.cancel = null
          if (keep && view.isConnected) param.set(value)
          release()
          view.paint()
        }
      })
    })
  }
  return view
}

function group(
  param,
  {
    style = 'segments',
    options = param.options,
    columns = options.length,
    disabled = false,
    inspect
  } = {}
) {
  // continuous controls can have named stops anywhere across their range.
  const intervals = options.length - 1
  const select = (index) => param.set(param.options ? index : param.at(index / intervals))
  const buttons = options.map(({ name, icon, text, color }, i) => {
    const b = button(name, { icon, text, style: 'segment', disabled, action: () => select(i) })
    inspect?.(b, i)
    if (color) b.style.setProperty('--kf-source', color)
    b.setAttribute('role', 'radio')
    b.addEventListener('keydown', (e) => {
      const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[e.key]
      if (!delta) return
      const n = buttons.length
      const step = Math.abs(delta) === n ? Math.sign(delta) : delta
      const next = (i + n + step) % n
      select(next)
      buttons[next].focus()
      e.preventDefault()
    })
    return b
  })
  const view = bind(
    param,
    'kf-group ' + style,
    (view, p) => {
      const position = p.options ? p.value : intervals * p.fraction()
      if (!p.options)
        view.style.setProperty('--kf-stop', ((position + 0.5) * 100) / options.length + '%')
      buttons.forEach((b, i) => {
        b.tabIndex = i === Math.round(position) ? 0 : -1
        if (!p.options) b.style.setProperty('--kf-weight', Math.max(0, 1 - Math.abs(position - i)))
        b.setAttribute('aria-checked', i === position)
      })
    },
    ...buttons
  )
  view.style.setProperty('--kf-cols', columns)
  view.setAttribute('role', 'radiogroup')
  view.setAttribute('aria-label', param.name)
  return view
}

export { knob, fader, number, select, toggle, group, menu }
