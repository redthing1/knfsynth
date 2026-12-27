import { el, span, button as controlButton, marker as controlMarker } from '../fabric/elements.js'
import {
  dialAngle,
  knob as controlKnob,
  number as controlNumber,
  fader as controlFader,
  group,
  select,
  toggle as controlToggle
} from '../fabric/controls.js'
import { Parameter } from '../fabric/parameter.js'
import { address, spec, title, targetTypes, incoming, clamp } from '../model/patch.js'
import { follow } from '../panels/modulation.js'
import { selectPad } from './actions.js'
import { editor } from './context.js'
import { fields } from '../../knf/patch/catalog.js'

const $ = (sel, el = document) => el.querySelector(sel)
const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel))

const mark = (n, text) => {
  n.title = text
  n.setAttribute('aria-label', text)
  return n
}

const id = (n, name) => {
  n.id = name
  return n
}

const pressed = (n, state) => {
  n.setAttribute('aria-pressed', !!state)
  return n
}

const button = (name, action, style = 'key', text = name) =>
  controlButton(name, { action, style, text })
const short = (name, text, action, style = 'key') => mark(button(name, action, style, text), name)
const icon = (name, glyph, action, style = 'icon') =>
  controlButton(name, { icon: glyph, style, action })
const cmd = (name, action, icon) => ({ name, action, icon })
const color = (m) => (m.color ? 'var(--knf-' + m.color + ')' : 'var(--knf-muted)')
const tint = (n, m) => {
  n.style.setProperty('--ink', color(m))
  return n
}

const get = (id) => editor.session.byId.get(id)
const part = (id) => editor.session.owners.get(id)
const val = (m, k) => editor.session.val(m, k)
const param = (m, k) => editor.session.param(m, k)
const fmt = (x, n = 1) => Number(x.toFixed(n)).toString().replace('-', '−')
const midi = (k) =>
  ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][k % 12] +
  (Math.floor(k / 12) - 1)
const ms = (x) => (x >= 1000 ? fmt(x / 1000, 2) + ' s' : fmt(x, x < 10 ? 1 : 0) + ' ms')
const freq = (x) => (x >= 1000 ? fmt(x / 1000, 2) + ' kHz' : fmt(x, x < 100 ? 1 : 0) + ' Hz')
function triggerAge(info, b) {
  if (!info?.count) return -1
  if (b && !info.timing?.[b.id]) return -1
  if (
    b?.pad &&
    (info.scope?.slice(0, -1) !== b.pad ||
      (editor.session.local && editor.session.local !== info.scope))
  )
    return -1
  return b ? info.timing[b.id].age : info.age
}

function live(n, paint) {
  n.dataset.reactive = ''
  n.reactive = () => paint(n)
  return n
}
// The Rack may have hundreds of off-screen plots. Keep them editable,
// but spend animation time only on instruments visible in the window.
const visible = new Set(),
  watching = new Set()
const observer = new IntersectionObserver((records) => {
  for (const { target: n, isIntersecting } of records) {
    if (!n.isConnected) continue
    if (isIntersecting) {
      visible.add(n)
      n.reactive?.()
      if (n.tick && editor.audio?.info && !editor.audio.info.preview) n.tick(editor.audio.info)
    } else visible.delete(n)
  }
})
function watch(n) {
  if (!watching.has(n)) {
    watching.add(n)
    observer.observe(n)
  }
}

function motion(n, paint) {
  n.dataset.motion = ''
  n.tick = (msg) => paint(msg, n)
  watch(n)
  return n
}

function animate(info) {
  for (const n of visible) if (n.tick && n.isConnected) n.tick(info)
}
let rendering = 0
function refresh() {
  if (rendering) return
  rendering = requestAnimationFrame(() => {
    rendering = 0
    for (const n of watching)
      if (!n.isConnected) {
        observer.unobserve(n)
        watching.delete(n)
        visible.delete(n)
      }
    for (const n of $$('[data-reactive]')) {
      if (n.classList.contains('plot')) {
        if (watching.has(n) && !visible.has(n) && n.painted) continue
        watch(n)
        n.painted = true
      }
      n.reactive()
    }
  })
}

function signal(m, k, controls) {
  return controls?.[m.id]?.[fields[m.kind].indexOf(k)] ?? val(m, k)
}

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
      () => follow({ to: m.id, key: k }),
      'mod-mark'
    )
    for (const route of assignments) {
      const src = get(route.from)
      const line = tint(span('stripe'), src)
      live(line, (n) => n.classList.toggle('is-off', !val(route, 'on')))
      b.append(line)
    }
    if (assignments.length) {
      const cap = $('.kf-dial', node)
      if (cap) {
        const marker = tint(span('travel'), get(assignments[0].from))
        motion(marker, (msg, n) => {
          const value = msg.controls?.[m.id]?.[fields[m.kind].indexOf(k)]
          n.hidden = value == null
          if (!n.hidden)
            n.style.transform = 'rotate(' + dialAngle(node.parameter.fraction(value)) + 'deg)'
        })
        marker.hidden = true
        cap.append(marker)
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

function source(m, style = 'source', name = m.name) {
  const suffix = name.match(/ \d+$/)?.[0] || ''
  const label = span('source-name', name.slice(0, name.length - suffix.length))
  const b = tint(
    short(
      m.name + ' · click for assignments, drag to a control',
      label,
      () => follow({ from: m.id }),
      style
    ),
    m
  )
  if (suffix) b.append(suffix)
  b.prepend(controlMarker(color(m)))
  b.dataset.source = m.id
  return b
}

function dialog(label, ...content) {
  const d = el('dialog', 'kf-popup float', ...content)
  d.setAttribute('aria-label', label)
  d.addEventListener('close', () => d.remove(), { once: true })
  d.addEventListener('pointerdown', (e) => {
    if (e.target === d) d.close()
  })
  $('#instrument').append(d)
  d.showModal()
  return d
}

function ask(label, value, fn) {
  const input = el('input', '')
  input.value = value
  input.spellcheck = false
  input.maxLength = 22
  input.setAttribute('aria-label', label)
  const form = el('form', '', el('label', '', label, input), icon('Apply', 'check'))
  form.lastChild.type = 'submit'
  const d = dialog(label, form)
  input.select()
  form.onsubmit = (e) => {
    e.preventDefault()
    const text = input.value.trim()
    d.close()
    if (text && text !== value) fn(text)
  }
}
let timeout
function say(text) {
  const n = $('#notice')
  n.hidden = false
  n.textContent = text
  clearTimeout(timeout)
  timeout = setTimeout(() => (n.hidden = true), 2300)
}
// A plotted edit snapshots once and uses the same Parameter as its dial.
function drag(n, label, start, move, up) {
  n.classList.add('draggable')
  n.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || editor.session.pending || n.hasPointerCapture(e.pointerId)) return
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

export {
  $,
  $$,
  mark,
  id,
  pressed,
  button,
  short,
  icon,
  cmd,
  color,
  tint,
  get,
  part,
  val,
  param,
  fmt,
  midi,
  ms,
  freq,
  live,
  motion,
  animate,
  refresh,
  signal,
  triggerAge,
  knob,
  number,
  fader,
  choice,
  toggle,
  power,
  segments,
  source,
  dialog,
  ask,
  say,
  drag
}
