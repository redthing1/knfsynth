import { hasWetTrim } from '../model/levels.js'
import { controlUse, tracksUsage } from '../model/assignment.js'
import {
  knob as controlKnob,
  number as controlNumber,
  fader as controlFader,
  group,
  select,
  toggle as controlToggle
} from '../fabric/controls.js'
import { span, marker as controlMarker, mark, row, gap, short, icon } from '../fabric/elements.js'
import { adjustable, captureDrag } from '../fabric/input.js'
import { hasContext, holdMenu } from '../fabric/menu.js'
import { plotAxis, relativeMotion } from '../fabric/adjustment.js'
import { Parameter } from '../fabric/parameter.js'
import { address, spec, title, targetTypes, clamp } from '../model/patch.js'
import { assignmentMark, routeMeter } from './assignments.js'
import { editor, color, tint, param } from './context.js'
import { showParam } from './readout.js'
import { live, refresh } from './live.js'
import { follow, selectPad } from './navigation.js'

function field(m, k, node, wrap = true) {
  const s = editor.session,
    a = address(m, k),
    d = spec(s.p, m, k),
    name = title(s.p, m, k)
  node.dataset.control = a
  node.setAttribute('aria-label', name)
  const hint = d.hint || (node.textContent === d.name ? '' : d.name)
  if (hint) node.title = hint
  if (k === 'trim' && hasWetTrim(m)) node.title = 'Play, then right-click to match the wet level'
  if (tracksUsage(m, k)) {
    live(node, (n) => {
      const use = controlUse(s, m, k)
      n.classList.toggle('unwired', !!use?.idle)
      const title = use?.label || hint
      if (n.title !== title) n.title = title
    })
  }
  if (m.kind === 'route' && k === 'amount') routeMeter(m, node)
  if (!wrap) return node
  const box = span('setting', node)
  box.dataset.knob = a
  if (d.span && targetTypes.has(m.kind)) {
    box.dataset.target = a
    box.append(assignmentMark(m, k, node, d.name))
  }
  if (s.applies(m)) {
    if (s.local) {
      const l = icon('Restore shared ' + d.name, 'links', () => s.clearLocal(m, k), 'restore')
      box.append(l)
      live(box, (n) => {
        const own = s.has(m, k)
        l.hidden = !own
        n.classList.toggle('exception', own)
        if (own) l.title = 'Restore ' + param(m, k).format(m[k])
      })
    } else {
      const hit = s.padFor(m)
      const stroke = ['A', 'B'].filter((x) => s.has(m, k, hit.id + x))
      if (stroke.length) {
        const badge = short(
          stroke.map((x) => (x === 'A' ? hit.main : hit.alt)).join(' & ') + ' override',
          stroke.map((x) => (x === 'A' ? hit.main : hit.alt)[0]).join(''),
          () => selectPad(hit.id, stroke[0]),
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

function balance(m, key, label) {
  return row(
    'ab-fader',
    label && span('balance-caption', label),
    span('side-A', 'A'),
    fader(m, key, { horizontal: true }),
    span('side-B', 'B')
  )
}

// a secondary readout shares the assignment and stroke override.
function readout(box, m, k, format) {
  const display = controlNumber(param(m, k), { format })
  box.firstChild.after(field(m, k, display, false))
  return box
}

function level(m, k, style, format) {
  const box = fader(m, k, { horizontal: true })
  box.classList.add('level', style)
  return readout(box, m, k, format)
}

function dialValue(m, k, caption, options, format) {
  const box = knob(m, k, caption, options)
  box.classList.add('dial-value')
  return readout(box, m, k, format)
}

function choice(m, k, attrs = {}) {
  const node = attrs.group ? group(param(m, k), attrs) : select(param(m, k), attrs)
  return field(m, k, node, editor.session.applies(m))
}

function toggle(m, k, opts = {}) {
  const t = controlToggle(param(m, k), opts)
  t.firstChild.dataset.control = address(m, k)
  mark(t.firstChild, title(editor.session.p, m, k))
  if (opts.compare) t.firstChild.title += ' · Hold to compare'
  return editor.session.applies(m) ? field(m, k, t) : t
}

function power(m) {
  return toggle(m, 'on', {
    style: 'icon',
    icon: 'power',
    compare(value) {
      const p = param(m, 'on')
      const held = { node: m, scope: editor.session.scopeFor(m), value }
      editor.comparison = held
      editor.audio.comparePower(m.id, held.scope)
      showParam(p)
      refresh()
      return () => {
        if (editor.comparison !== held) return
        editor.comparison = null
        editor.audio.comparePower()
        if (editor.session?.byId.get(m.id) === m) showParam(p)
        refresh()
      }
    }
  })
}

function segments(name, items, current, fn, options) {
  const p = new Parameter({
    name,
    options: items,
    initial: Math.max(
      0,
      items.findIndex((x) => (x.name || x) === current)
    ),
    change: (q) => fn(items[q.value].name || items[q.value], q.value)
  })
  return group(p, options)
}

function source(m, style = 'source', name = m.name, activate) {
  const suffix = name.match(/ \d+$/)?.[0] || ''
  const label = span('source-name', name.slice(0, name.length - suffix.length))
  const b = tint(
    short(m.name + ' · Drag to assign', label, activate ?? (() => follow({ from: m.id })), style),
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

// a graph edits the same fields as the surrounding controls. context
// actions and exact entry should reach those fields from either place.
// the same assignment can be reached on its dial or on the signal path.
export function signalControl(button, m, key) {
  button.dataset.control = button.dataset.target = address(m, key)
  return adjustable(button, param(m, key))
}

export function plotField(plot, m, locate) {
  if (!plot.classList.contains('plot')) plot.classList.add('plot-field')
  plot.fieldAt = (point) => {
    const { left, top, width: w, height: h } = plot.getBoundingClientRect()
    const key = locate({ x: (point.x - left) / w, y: (point.y - top) / h, w, h })
    if (key) return param(m, key)
  }
}

// split an unmarked surface while assigning. tools with their own
// handles keep their natural targets.
export function axisTargets(plot, m, across, up, tool) {
  const label = (key, arrow) => span('', span('', param(m, key).name), arrow)
  const targets = row('axis-targets')
  plot.append(targets)
  function bind(x, y) {
    across = x
    up = y
    targets.replaceChildren(label(x, '↔'), label(y, '↕'))
  }
  bind(across, up)
  plotField(plot, m, (p) => (tool?.editing() ? tool.field(p) : p.x < 0.5 ? across : up))
  plot.dropSide = (key) => {
    if (!tool?.editing()) return key === across ? 'across' : 'up'
  }
  return bind
}

// A plot's axis captions also act as independent, fine adjustments.
export function plotAxes(m, across, up, reading) {
  const label = (key, style, arrow) => {
    const name = param(m, key).name
    const node = span(style, name + ' ' + arrow)
    plotField(node, m, () => key)
    return dragAxis(node, m, name, key, key)
  }
  return row('plot-axes', label(across, 'axis-x', '↔'), label(up, 'axis-y', '↕'), reading)
}

// lock to the first deliberate direction so a long sweep on a small
// plot can leave the other setting exactly where it was.
export function dragAxis(plot, m, label, across, up, bind, finish) {
  if (!plot.fieldAt && across !== up && typeof across === 'string' && typeof up === 'string')
    axisTargets(plot, m, across, up)
  return drag(
    plot,
    label,
    (start) => axisMotion(m, start, across, up, bind),
    (q, move) => move(q),
    finish
  )
}

export function axisMotion(m, start, across, up, bind) {
  let control, move
  return (q) => {
    if (!move) {
      const x = Math.abs(q.dx * q.w)
      const y = Math.abs(q.dy * q.h)
      if (Math.max(x, y) < 2) return
      const horizontal = x > y
      const axis = horizontal ? across : up
      const key = typeof axis === 'function' ? axis(start) : axis
      const [node, field] = Array.isArray(key) ? key : [m, key]
      control = param(node, field)
      move = bind?.(field, control, start)
      if (!move) {
        const size = horizontal ? q.w : q.h
        // a small strip still needs a full gesture for the whole range.
        const change = plotAxis(control, size, across === up ? Math.max(128, size) : size)
        move = (p) => change(horizontal ? p.dx : -p.dy, p.travel(horizontal ? 'x' : 'y').fine)
      }
    }
    move(q)
    showParam(control)
  }
}

function drag(n, label, start, move, up) {
  n.classList.add('draggable')
  n.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.ctrlKey || editor.session.pending || n.hasAttribute('data-active'))
      return
    const { pointerId: p, clientX: x, clientY: y } = e
    const { left, top, width: w, height: h } = n.getBoundingClientRect()
    const motion = relativeMotion()
    const point = (ev) => {
      const dx = (ev.clientX - x) / w
      const dy = (ev.clientY - y) / h
      return {
        x: clamp((ev.clientX - left) / w),
        y: clamp((ev.clientY - top) / h),
        dx,
        dy,
        w,
        h,
        ev,
        travel(axis) {
          const cross = axis === 'x' ? dy * h : axis === 'y' ? dx * w : 0
          return motion(dx, dy, ev.shiftKey, ev.pointerType === 'touch' ? cross : 0)
        }
      }
    }
    const data = start(point(e))
    if (data === false) return
    e.preventDefault()
    captureDrag(n, e)
    const s = editor.session
    // A picker can own its selection without opening a patch edit.
    if (label) s.begin(label, data?.owner)
    n.dataset.active = ''
    // Wait for movement before painting a touch that could open the plot menu.
    let hold
    if (e.pointerType === 'touch' && (hasContext(n) || n.fieldAt?.({ x, y })))
      hold = holdMenu(e.target, () => finish(false), e)
    const onmove = (event) => {
      if (event.pointerId !== p) return
      if (hold) {
        if (event.type !== 'pointerup' && Math.hypot(event.clientX - x, event.clientY - y) < 5)
          return
        clearTimeout(hold)
        hold = null
      }
      move(point(event), data)
    }
    const key = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        finish(true)
      }
    }
    const stop = (e) => {
      if (e.pointerId === p) {
        // A double tap can finish the edit by resetting a whole plot.
        if (e.type === 'pointerup' && (!label || s.pending)) onmove(e)
        finish(e.type !== 'pointerup')
      }
    }
    const blur = () => finish(true)
    function finish(cancel) {
      clearTimeout(hold)
      window.removeEventListener('keydown', key)
      window.removeEventListener('blur', blur)
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'])
        n.removeEventListener(ev, stop)
      n.removeEventListener('pointermove', onmove)
      delete n.dataset.active
      if (n.hasPointerCapture(p)) n.releasePointerCapture(p)
      if (s === editor.session) {
        if (label) s.finish(cancel)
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
  field,
  knob,
  number,
  fader,
  balance,
  dialValue,
  level,
  choice,
  toggle,
  power,
  segments,
  source,
  pair,
  keys as slides,
  drag
}
