import { fields } from '../../knf/patch/catalog.js'
import {
  dialAngle,
  knob as controlKnob,
  number as controlNumber,
  fader as controlFader,
  group,
  select,
  toggle as controlToggle
} from '../fabric/controls.js'
import {
  span,
  marker as controlMarker,
  $,
  mark,
  row,
  gap,
  short,
  icon
} from '../fabric/elements.js'
import { Parameter } from '../fabric/parameter.js'
import { address, spec, title, targetTypes, incoming, clamp } from '../model/patch.js'
import { editor, color, tint, get, val, param } from './context.js'
import { live, motion } from './live.js'
import { follow, selectPad } from './navigation.js'

function field(m, k, node, wrap = true) {
  const s = editor.session,
    a = address(m, k),
    d = spec(s.p, m, k),
    name = title(s.p, m, k)
  node.dataset.control = a
  node.setAttribute('aria-label', name)
  node.title = name
  if (!wrap) return node
  const box = span('setting', node)
  box.dataset.knob = a
  if (d.span && targetTypes.has(m.kind)) {
    const assignments = incoming(s.p, m.id, k)
    box.dataset.target = a
    const b = short(
      'Modulate ' + name + ' · hold V to peek',
      '',
      (e) => editor.redraw.routes(e.currentTarget),
      'mod-mark'
    )
    b.setAttribute('aria-haspopup', 'dialog')
    b.setAttribute('aria-expanded', 'false')
    for (const route of assignments) {
      const src = get(route.from)
      const line = tint(span('stripe'), src)
      live(line, (n) => n.classList.toggle('is-off', !val(route, 'on')))
      b.append(line)
    }
    if (assignments.length) {
      const cap = $('.kf-dial', node)
      const rail = $('.kf-rail', node)
      if (cap || rail) {
        // observe the visible surface. a hidden marker cannot observe its
        // own first intersection when the first note arrives.
        const surface = cap || rail
        const marker = tint(span('travel'), get(assignments[0].from))
        marker.hidden = true
        surface.append(marker)
        const port = fields[m.kind].indexOf(k)
        motion(surface, (msg) => {
          const value = msg.controls?.[m.id]?.[port]
          marker.hidden = value == null
          if (marker.hidden) return
          const position = node.parameter.fraction(value)
          if (cap) marker.style.transform = 'rotate(' + dialAngle(position) + 'deg)'
          else marker.style.setProperty('--position', position * 100 + '%')
        })
      }
    } else b.append(span('mark-add', '+'))
    box.append(b)
  }
  if (s.applies(m)) {
    if (s.local) {
      const l = icon(
        'Return ' + name + ' to shared value',
        'links',
        () => s.clearLocal(m, k),
        'restore'
      )
      box.append(l)
      live(box, (n) => {
        const own = s.has(m, k)
        l.hidden = !own
        n.classList.toggle('exception', own)
        if (own) l.title = 'Share again · ' + param(m, k).format(m[k])
      })
    } else {
      const stroke = ['A', 'B'].filter((x) => s.has(m, k, s.pad + x))
      if (stroke.length) {
        const hit = s.padData
        const badge = short(
          stroke.map((x) => (x === 'A' ? hit.main : hit.alt)).join(' & ') + ' has a separate value',
          stroke.map((x) => (x === 'A' ? hit.main : hit.alt)[0]).join(''),
          () => selectPad(s.pad, stroke[0]),
          'exception-tag'
        )
        box.append(badge)
      }
    }
  }
  return box
}

const knob = (m, k, caption, attrs = {}) =>
  field(
    m,
    k,
    controlKnob(param(m, k), { face: m.kind === 'route' ? 'dark' : 'ivory', caption, ...attrs })
  )
const number = (m, k, attrs = {}) => field(m, k, controlNumber(param(m, k), attrs))
const fader = (m, k, attrs = {}) => field(m, k, controlFader(param(m, k), attrs))
function choice(m, k, attrs = {}) {
  const node = attrs.group ? group(param(m, k), attrs) : select(param(m, k), attrs)
  return field(m, k, node, editor.session.applies(m))
}

function toggle(m, k, opts = {}) {
  const t = controlToggle(param(m, k), opts)
  t.firstChild.dataset.control = address(m, k)
  mark(t.firstChild, title(editor.session.p, m, k))
  return editor.session.applies(m) ? field(m, k, t) : t
}

const power = (m) => toggle(m, 'on', { style: 'icon', icon: 'power' })
function segments(name, items, current, fn) {
  const p = new Parameter({
    name,
    options: items,
    initial: Math.max(
      0,
      items.findIndex((x) => (x.name || x) === current)
    ),
    change: (q) => fn(items[q.value].name || items[q.value], q.value)
  })
  return group(p)
}

function source(m, style = 'source', name = m.name, activate) {
  const suffix = name.match(/ \d+$/)?.[0] || ''
  const label = span('source-name', name.slice(0, name.length - suffix.length))
  const b = tint(
    short(
      m.name + ' · click for assignments, drag to a control',
      label,
      activate ?? (() => follow({ from: m.id })),
      style
    ),
    m
  )
  if (suffix) b.append(suffix)
  b.prepend(controlMarker(color(m)))
  b.dataset.source = m.id
  return b
}

function pair(m, k, label, steps = false) {
  return row(
    'pair',
    span('pair-name', label || param(m, k).name),
    gap(),
    number(m, k, { arrows: steps })
  )
}

function keys(m) {
  return ['a', 'd', 's', 'r'].map((k) => fader(m, k, { caption: k.toUpperCase(), length: 48 }))
}

function drag(n, label, start, move, up) {
  n.classList.add('draggable')
  n.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.ctrlKey || editor.session.pending || n.hasPointerCapture(e.pointerId))
      return
    const p = e.pointerId,
      box = n.getBoundingClientRect(),
      x = e.clientX,
      y = e.clientY
    const point = (ev) => ({
      x: clamp((ev.clientX - box.left) / box.width),
      y: clamp((ev.clientY - box.top) / box.height),
      dx: (ev.clientX - x) / box.width,
      dy: (ev.clientY - y) / box.height,
      w: box.width,
      h: box.height,
      ev
    })
    const data = start(point(e))
    if (data === false) return
    e.preventDefault()
    n.setPointerCapture(p)
    const s = editor.session
    s.begin(label, data?.owner)
    n.dataset.active = ''
    const onmove = (event) => {
      if (event.pointerId === p) move(point(event), data)
    }
    const key = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        finish(true)
      }
    }
    const stop = (e) => {
      if (e.pointerId === p) {
        if (e.type === 'pointerup') onmove(e)
        finish(e.type !== 'pointerup')
      }
    }
    const blur = () => finish(true)
    function finish(cancel) {
      window.removeEventListener('keydown', key)
      window.removeEventListener('blur', blur)
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'])
        n.removeEventListener(ev, stop)
      n.removeEventListener('pointermove', onmove)
      delete n.dataset.active
      if (n.hasPointerCapture(p)) n.releasePointerCapture(p)
      if (s === editor.session) {
        s.finish(cancel)
        up?.(cancel, data)
      }
    }
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'])
      n.addEventListener(ev, stop)
    window.addEventListener('keydown', key)
    window.addEventListener('blur', blur)
    n.addEventListener('pointermove', onmove)
    onmove(e)
  })
  return n
}

export { knob, number, fader, choice, toggle, power, segments, source, pair, keys as slides, drag }
