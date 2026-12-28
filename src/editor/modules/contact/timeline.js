import { limits, contactPoint } from '../../../knf/patch/catalog.js'
import { cmd, div, row, span, pressed, short, icon, gap, $ } from '../../fabric/elements.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import { freq, ms } from '../../fabric/parameter.js'
import { canvas, curve } from '../../fabric/plot.js'
import { contact } from '../../model/contact.js'
import { clamp } from '../../model/patch.js'
import { editor, contactSelection } from '../../workspace/context.js'
import { drag } from '../../workspace/controls.js'
import { listen } from '../../workspace/listening.js'
import { refresh, live } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { points, name, index, select, add, rename, remove, measure } from './state.js'

function trackMenu(m, lane, i, axis) {
  onContext(lane, (target, pos) => {
    select(m, i)
    const commands = [
      cmd('Rename…', () => rename(m)),
      cmd('Listen to this contact', () => listen(m.id, 'contact'))
    ]
    if (points(m).length < limits.contacts) {
      const r = $('.plot', lane).getBoundingClientRect()
      const at = ((pos?.x - r.x) / r.width) * axis.span + axis.left
      if (at >= 0 && at <= contactPoint.at.max) {
        const time = Math.round(at * 100) / 100
        commands.push(
          cmd('Tap at ' + ms(time), () => add(m, 'tap', time)),
          cmd('Band at ' + ms(time), () => add(m, 'band', time))
        )
      }
      commands.push(cmd('Duplicate', () => add(m, 'copy')))
    }
    commands.push(cmd('Flip polarity', () => editor.session.reshape(m, (x) => (x[i].level *= -1))))
    if (points(m).length > 1) commands.push(cmd('Remove', () => remove(m)))
    return openCommands(lane, name(m, i), commands, pos)
  })
}

function gesture(m, g, i, axis, geometry) {
  const mode = (q) => {
    const { peak, tail } = geometry
    const dx = (x) => Math.abs(q.x - x) * q.w
    if (dx(tail) < 8 && q.y > 0.45 && dx(tail) < dx(peak)) return 'tail'
    if (dx(peak) < 9 && q.ev.altKey) return 'rise'
    return 'place'
  }
  g.addEventListener('pointermove', (e) => {
    if (!e.buttons) {
      const r = g.getBoundingClientRect()
      g.dataset.grip = mode({
        x: (e.clientX - r.x) / r.width,
        y: (e.clientY - r.y) / r.height,
        w: r.width,
        ev: e
      })
    }
  })
  drag(
    g,
    'Shape contact',
    (q) => {
      select(m, i)
      axis.hold = true
      return { origin: { ...points(m)[i] }, mode: mode(q), fine: q.ev.shiftKey }
    },
    (q, held) => {
      const x = q.dx * q.w,
        y = q.dy * q.h
      if (!held.moved && Math.hypot(x, y) < 2) return
      held.moved = true
      const fine = held.fine ? 0.1 : 1
      const dt = (Math.abs(x) < Math.min(4, 0.2 * Math.abs(y)) ? 0 : q.dx) * axis.span * fine
      const dy = (Math.abs(y) < Math.min(4, 0.2 * Math.abs(x)) ? 0 : q.dy) * fine
      const change = contact.move(held.origin, held.mode, dt, dy)
      editor.session.reshape(m, (x) => Object.assign(x[i], change))
      const p = points(m)[i]
      axis.guide =
        held.mode === 'tail' ? contact.end(p) : held.mode === 'rise' ? p.at + p.rise : p.at
      if (held.mode === 'place') read(name(m, i), ms(change.at) + ' · ' + change.level + '%')
      else read(held.mode === 'tail' ? 'Tail' : 'Rise', ms(change.decay ?? change.rise))
    },
    () => {
      axis.guide = null
      axis.hold = false
      read()
      refresh()
    }
  )
}

function lane(m, i, axis) {
  const identify = short('Select ' + name(m, i), '', () => select(m, i), 'contact-name')
  const value = span('contact-id', name(m, i))
  const detail = span('contact-detail')
  identify.append(value, detail)
  identify.addEventListener('dblclick', () => rename(m))
  identify.addEventListener('keydown', (e) => {
    const d = { ArrowUp: -1, ArrowDown: 1 }[e.key]
    if (!d) return
    e.preventDefault()
    const next = clamp(i + d, 0, points(m).length - 1)
    select(m, next)
    const scroll = identify.closest('.contact-lanes')
    const target = scroll.children[next + 1]
    $('.contact-name', target).focus({ preventScroll: true })
    target.scrollIntoView({ block: 'nearest' })
  })

  const g = canvas(
    'Drag for start and gain · drag the end for tail · Alt-drag the peak for rise · Shift for fine edits',
    'contact-envelope'
  )
  const area = g.trace('shade'),
    line = g.trace('main-line')
  const floor = 0.91
  const tip = g.handle(null, 'node tap-peak')
  const edge = g.handle(null, 'node tap-tail')
  const base = g.trace('contact-bottom')
  const guide = g.trace('contact-cursor')
  const geometry = {}
  gesture(m, g, i, axis, geometry)
  const node = row('contact-lane', identify, g)
  trackMenu(m, node, i, axis)
  return live(node, () => {
    const p = points(m)[i]
    const selected = index(m) === i
    pressed(identify, selected)
    node.classList.toggle('active', selected)
    node.classList.toggle('band', !!p.width)
    const title = name(m, i)
    if (value.textContent !== title) {
      value.textContent = title
      identify.title = 'Select ' + title
      identify.setAttribute('aria-label', identify.title)
    }
    const pitch = freq(p.hz)
    if (detail.textContent !== pitch) detail.textContent = pitch
    const shape = measure(m, p)
    const { at, rise, decay, steps, samples } = shape
    const x = (t) => (t - axis.left) / axis.span
    const mark = x(axis.guide) * 360
    guide(axis.guide == null ? '' : 'M' + mark + ' 0V100')
    const left = x(at)
    const peak = x(at + rise)
    const tail = x(at + rise + decay)
    const height = (gain) => floor - 0.79 * Math.sqrt(Math.abs(shape.level) * gain)
    const attack = curve(steps, (_, f) => height(samples[Math.round(steps * f) * 3]), left, peak)
    const release = curve(
      steps,
      (_, f) => height(samples[Math.round(steps * f) * 3 + 1]),
      peak,
      tail
    )
    const segment = attack + 'L' + release.slice(1)
    line(segment)
    area(segment + 'Z')
    base('M' + left * 360 + ' 91L' + tail * 360 + ' 91')
    geometry.peak = peak
    geometry.tail = tail
    tip(peak, height(samples[1]))
    edge(tail, floor)
  })
}

function ruler(axis) {
  const scale = div('contact-scale')
  const label = div('contact-unit', 'ms')
  const count = 8
  const ticks = Array.from({ length: count }, () => span(''))
  const guide = span('contact-guide')
  scale.append(...ticks, guide)
  return live(row('contact-ruler', label, scale), () => {
    const x = (axis.guide - axis.left) / axis.span
    guide.hidden = axis.guide == null || x < 0 || x > 1
    if (!guide.hidden) {
      guide.style.left = x * 100 + '%'
      guide.classList.toggle('end', x > 0.78)
      guide.textContent = +axis.guide.toFixed(2) + ' ms'
    }
    for (const [i, tick] of ticks.entries()) {
      const t = +(axis.left + (axis.span * i) / count).toFixed(2)
      if (tick.textContent !== String(t)) tick.textContent = t
    }
  })
}

function timeAxis(m) {
  const view = contactSelection(m)
  const axis = { left: 0, span: 1, hold: false }
  let previous
  function frame() {
    if (axis.hold) return
    const p = points(m)[index(m)]
    const full = contact.extent(points(m))
    const target = Math.max(1, full / (view.zoom || 1))
    const unit = 10 ** Math.floor(Math.log10(target / 8))
    const step = Math.ceil(target / (4 * unit)) * 0.5
    axis.span = step * unit * 8
    if (previous !== index(m)) {
      const peak = p.at + p.rise
      const start = view.offset || 0
      if (peak < start || peak > start + axis.span) view.offset = peak - axis.span * 0.2
      previous = index(m)
    }
    axis.left = clamp(view.offset || 0, 0, Math.max(0, full - axis.span))
    const [earlier, out, fit, near, later] = tools.children
    earlier.disabled = axis.left <= 0
    out.disabled = fit.disabled = !(view.zoom > 1)
    near.disabled = view.zoom >= 128 || target <= 1
    later.disabled = axis.left + axis.span >= full
  }
  const zoom = (d) => {
    frame()
    const p = points(m)[index(m)]
    const focus = p.at + p.rise
    const x = clamp((focus - axis.left) / axis.span, 0.1, 0.8)
    view.zoom = d ? clamp((view.zoom || 1) * d, 1, Math.min(128, contact.extent(points(m)))) : 1
    frame()
    view.offset = view.zoom === 1 ? 0 : Math.max(0, focus - axis.span * x)
    refresh()
  }
  const pan = (d) => {
    view.offset = axis.left + axis.span * d
    refresh()
  }
  const tools = row(
    'contact-zoom',
    icon('Earlier', 'prev', () => pan(-0.5)),
    icon('Zoom out', 'minus', () => zoom(0.5)),
    short('Fit all contacts', 'Fit', () => zoom(0)),
    icon('Zoom in', 'plus', () => zoom(2)),
    icon('Later', 'next', () => pan(0.5))
  )
  return { axis, frame, tools }
}

export function timeline(m) {
  const { axis, frame, tools } = timeAxis(m)
  frame()
  const n = points(m).length
  const controls = row(
    'contact-actions',
    short('Add tap', '+ Tap', () => add(m, 'tap')),
    short('Add noise band', '+ Band', () => add(m, 'band')),
    short('Duplicate contact', 'Duplicate', () => add(m, 'copy')),
    icon('Remove contact', 'close', () => remove(m)),
    gap(),
    tools
  )
  const [tap, band, copy, erase] = controls.children
  tap.disabled = band.disabled = copy.disabled = n >= limits.contacts
  erase.disabled = n === 1
  const lanes = live(
    div('contact-lanes', ruler(axis), ...points(m).map((_, i) => lane(m, i, axis))),
    frame
  )
  requestAnimationFrame(() => {
    if (lanes.isConnected) lanes.children[index(m) + 1].scrollIntoView({ block: 'nearest' })
  })
  return { track: div('contact-track', controls, lanes), axis }
}
