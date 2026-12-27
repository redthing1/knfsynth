;(function (K) {
  'use strict'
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

  function el(tag, cls, ...items) {
    const node = document.createElement(tag)
    node.className = cls
    for (const item of items.flat()) if (item != null && item !== false) node.append(item)
    return node
  }
  const span = (cls, ...content) => el('span', cls, ...content)
  const div = (cls, ...items) => el('div', cls, ...items)
  const row = (cls, ...items) => div('kf-row ' + cls, ...items)
  const head = (cls, ...items) => div('kf-head ' + cls, ...items)
  const panel = (cls, ...items) => el('section', 'kf-panel ' + cls, ...items)
  const gap = () => span('kf-slot')
  const label = (text) => span('kf-caption', text)
  const glyph = (name) => name && K.icon(name)
  function marker(color) {
    const dot = span('kf-gem')
    if (color) dot.style.setProperty('--kf-source', color)
    dot.setAttribute('aria-hidden', 'true')
    return dot
  }

  function bind(param, cls, paint, ...children) {
    const view = el('knf-bind', cls, ...children)
    view.parameter = param
    view.paint = () => paint(view, param)
    return view
  }

  function button(name, { text, icon, style = 'key', action, disabled = false } = {}) {
    const b = el('button', 'kf-btn ' + style, glyph(icon), text ?? (icon ? '' : name))
    b.type = 'button'
    b.setAttribute('aria-label', name)
    if (icon || (text != null && text !== name)) b.title = name
    b.disabled = disabled
    if (action) b.addEventListener('click', action)
    return b
  }

  // A turn is a 300-degree sweep with a 60-degree open sector.
  const angle = (f) => (f - 0.5) * 300
  function point(f) {
    const a = (angle(f) * Math.PI) / 180
    return [36 + 32.6 * Math.sin(a), 36 - 32.6 * Math.cos(a)]
  }
  function arc(start, end) {
    const [a, b] = start < end ? [start, end] : [end, start]
    if (b - a < 0.0001) return ''
    return `M${point(a)}A32.6 32.6 0 ${b - a > 0.6 ? 1 : 0} 1 ${point(b)}`
  }
  // The index and sweep share one vector coordinate system, including on small dials.
  function dial(face, origin, accent) {
    const ns = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(ns, 'svg')
    svg.setAttribute('viewBox', '0 0 72 72')
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('fill', 'none')
    function add(cls, d = '') {
      const p = document.createElementNS(ns, 'path')
      p.setAttribute('class', cls)
      p.setAttribute('d', d)
      svg.append(p)
      return p
    }
    const light = face === 'ivory'
    if (!light) add('kf-track', arc(0, 1))
    const line = !light || accent ? add('kf-arc') : null
    if (accent) line.style.setProperty('--kf-source', accent)
    const hand = add('kf-pointer', light ? 'M36 14V30.5' : 'M36 18V29')
    return {
      svg,
      paint(f) {
        hand.setAttribute('transform', `rotate(${angle(f)} 36 36)`)
        if (line) line.setAttribute('d', arc(origin, f))
      }
    }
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
    return K.editable(view, { disabled })
  }

  function fader(
    param,
    { horizontal = false, caption = horizontal ? '' : param.name, length, disabled = false } = {}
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
    return K.editable(view, { rail, horizontal, disabled })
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

  function number(param, { arrows = false, format, disabled = false } = {}) {
    const view = bind(param, 'kf-number', (view, p) => {
      view.textContent = format ? format(p.value) : p.format()
    })
    K.editable(view, { disabled })
    return arrows ? row('', view, steps(param, { stacked: true, disabled })) : view
  }

  function select(param, { arrows = true, icon, disabled = false } = {}) {
    const value = span('kf-selection')
    const b = button(param.name, { text: ' ', style: 'select', disabled })
    b.replaceChildren(...(icon ? [glyph(icon)] : []), value)
    b.setAttribute('aria-haspopup', 'listbox')
    b.setAttribute('aria-expanded', 'false')
    b.addEventListener('click', () =>
      K.openMenu(b, param.name, param.options, param.value, (i) => param.set(i))
    )
    b.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        param.nudge(e.key === 'ArrowDown' ? 1 : -1)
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
        if (items.length) K.openMenu(b, name, items, null, (i) => items[i].action(b))
      }
    })
    b.setAttribute('aria-haspopup', 'menu')
    b.setAttribute('aria-expanded', 'false')
    b.title = name
    return b
  }

  function toggle(param, { text, icon, style = 'key', disabled = false } = {}) {
    const b = button(param.name, {
      text,
      icon,
      style,
      disabled,
      action: () => param.set(param.value === param.min ? param.max : param.min)
    })
    return bind(
      param,
      'kf-flag',
      (view, p) => {
        b.setAttribute('aria-pressed', p.value !== p.min)
      },
      b
    )
  }

  function group(
    param,
    { style = 'segments', columns = param.options.length, disabled = false } = {}
  ) {
    const buttons = param.options.map(({ name, icon, text, color }, i) => {
      const b = button(name, { icon, text, style: 'segment', disabled, action: () => param.set(i) })
      if (color) b.style.setProperty('--kf-source', color)
      b.setAttribute('role', 'radio')
      b.addEventListener('keydown', (e) => {
        const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[e.key]
        if (!delta) return
        const n = buttons.length
        const step = Math.abs(delta) === n ? Math.sign(delta) : delta
        param.set((i + n + step) % n)
        buttons[param.value].focus()
        e.preventDefault()
      })
      return b
    })
    const view = bind(
      param,
      'kf-group ' + style,
      (view, p) => {
        buttons.forEach((b, i) => {
          b.tabIndex = i === p.value ? 0 : -1
          b.setAttribute('aria-checked', i === p.value)
        })
      },
      ...buttons
    )
    view.style.setProperty('--kf-cols', columns)
    view.setAttribute('role', 'radiogroup')
    view.setAttribute('aria-label', param.name)
    return view
  }

  Object.assign(K, {
    el,
    div,
    span,
    row,
    panel,
    head,
    gap,
    marker,
    dialAngle: angle,
    button,
    knob,
    fader,
    number,
    select,
    toggle,
    group,
    menu
  })
})((globalThis.KNF ||= {}))
