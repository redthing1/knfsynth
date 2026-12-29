import { limits, contactPoint } from '../../../knf/patch/catalog.js'
import { cmd, div, row, span, pressed, short, icon, gap, $ } from '../../fabric/elements.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import { freq, ms } from '../../fabric/parameter.js'
import { canvas, curve } from '../../fabric/plot.js'
import { contact } from '../../model/contact.js'
import { bounceRoom } from '../../model/contact_bounce.js'
import { capture, dragGroup, shape } from '../../model/contact_group.js'
import { clamp } from '../../model/patch.js'
import { editor, contactSelection } from '../../workspace/context.js'
import { drag } from '../../workspace/controls.js'
import { listenAcross } from '../../workspace/listen_path.js'
import { followSelection, listen } from '../../workspace/listening.js'
import { refresh, live } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { bounceContacts } from './bounce.js'
import { clipboardItems, copySelection, pasteSelection } from './clipboard.js'
import {
  points,
  name,
  index,
  selected,
  select,
  add,
  rename,
  remove,
  invert,
  measure,
  travel
} from './state.js'

function trackMenu(m, lane, i, axis) {
  onContext(lane, (target, pos) => {
    if (!selected(m).includes(i)) select(m, i)
    const n = selected(m).length
    const count = points(m).length
    const commands = [
      n > 1 ? cmd('Only ' + name(m, i), () => select(m, i)) : cmd('Rename…', () => rename(m)),
      cmd(n > 1 ? 'Listen to selection' : 'Listen to this contact', () => listen(m.id, 'contact'))
    ]
    const r = $('.plot', lane).getBoundingClientRect()
    const at = ((pos?.x - r.x) / r.width) * axis.span + axis.left
    const time = pos?.x >= r.x && at <= contactPoint.at.max ? Math.round(at * 100) / 100 : null
    commands.push(...clipboardItems(m, time))
    if (count < limits.contacts) {
      if (time != null) {
        commands.push(
          cmd('Tap at ' + time + ' ms', () => add(m, 'tap', time)),
          cmd('Band at ' + time + ' ms', () => add(m, 'band', time))
        )
      }
      if (count + n <= limits.contacts) commands.push(cmd('Duplicate', () => add(m, 'copy')))
      if (bounceRoom(points(m), selected(m)).available)
        commands.push(cmd('Bounce…', () => bounceContacts(m)))
    }
    commands.push(cmd('Flip polarity', () => invert(m)))
    if (n < count) commands.push(cmd('Remove', () => remove(m)))
    return openCommands(lane, n > 1 ? n + ' contacts' : name(m, i), commands, pos)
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
      if (!selected(m).includes(i)) select(m, i)
      axis.hold = true
      const origin = capture(points(m), selected(m))
      return { origin, mode: mode(q) }
    },
    (q, held) => {
      const offset = travel(q, held)
      if (!offset) return
      const dt = offset.dx * axis.span
      const dy = offset.dy
      const { origin, mode } = held
      const group = origin.rows.length > 1
      const edit = group
        ? dragGroup(origin, i, mode, dt, dy)
        : contact.move(origin.rows[0], mode, dt, dy)
      editor.session.reshape(m, (x) => {
        if (group) shape(x, origin, edit)
        else Object.assign(x[i], edit)
      })
      const p = points(m)[i]
      axis.guide = mode === 'tail' ? contact.end(p) : mode === 'rise' ? p.at + p.rise : p.at
      if (group && mode === 'tail') read('Span', ms(capture(points(m), selected(m)).span))
      else if (mode === 'place') read(name(m, i), ms(p.at) + ' · ' + +p.level.toFixed(2) + '%')
      else read(mode === 'tail' ? 'Tail' : 'Rise', ms(p[mode === 'tail' ? 'decay' : 'rise']))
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
  const toggle = icon(
    'Include ' + name(m, i),
    'check',
    () => select(m, i, 'toggle'),
    'flat contact-check'
  )
  const identify = short(
    'Select ' + name(m, i),
    '',
    (e) => {
      select(m, i, e.shiftKey ? 'range' : e.metaKey || e.ctrlKey ? 'toggle' : 'one')
    },
    'contact-name'
  )
  identify.title = 'Shift-click for range · M to listen'
  const value = span('contact-id', name(m, i))
  const detail = span('contact-detail')
  identify.append(value, detail)
  identify.addEventListener('dblclick', () => rename(m))
  identify.addEventListener('keydown', (e) => {
    const d = { ArrowUp: -1, ArrowDown: 1 }[e.key]
    if (!d) return
    e.preventDefault()
    const next = clamp(i + d, 0, points(m).length - 1)
    select(m, next, e.shiftKey ? 'range' : 'one')
    const scroll = identify.closest('.contact-lanes')
    const target = scroll.children[next + 1]
    $('.contact-name', target).focus({ preventScroll: true })
    target.scrollIntoView({ block: 'nearest' })
  })

  const g = canvas('Drag the tip for length · Alt-drag for rise', 'contact-envelope')
  const area = g.trace('shade'),
    line = g.trace('main-line')
  const floor = 0.91
  const tip = g.handle(null, 'node tap-peak')
  const edge = g.handle(null, 'node tap-tail')
  const base = g.trace('contact-bottom')
  const guide = g.trace('contact-cursor')
  const geometry = {}
  gesture(m, g, i, axis, geometry)
  g.addEventListener('pointerdown', () => identify.focus({ preventScroll: true }))
  const node = row('contact-lane', row('contact-label', toggle, identify), g)
  listenAcross(node, m, 'contact', {
    at: () => i,
    current: () => index(m),
    select: (k) => select(m, k),
    keepGroup() {
      if (selected(m).length === 1) return
      const saved = { ...contactSelection(m) }
      return () => {
        Object.assign(contactSelection(m), saved)
        followSelection(m, 'contact')
        refresh()
      }
    }
  })
  trackMenu(m, node, i, axis)
  return live(node, () => {
    const p = points(m)[i]
    const active = selected(m).includes(i)
    pressed(toggle, active)
    pressed(identify, active)
    node.classList.toggle('active', active)
    node.classList.toggle('band', !!p.width)
    tip.element.classList.toggle('negative', p.level < 0)
    const title = name(m, i)
    if (value.textContent !== title) {
      value.textContent = title
      identify.setAttribute('aria-label', 'Select ' + title)
      toggle.setAttribute('aria-label', 'Include ' + title)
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

function ruler(m, axis) {
  const scale = div('contact-scale')
  const all = icon(
    'Select all contacts',
    'check',
    () => {
      select(m, index(m), selected(m).length === points(m).length ? 'one' : 'all')
    },
    'flat contact-check'
  )
  const label = row('contact-label', all, gap(), span('contact-unit', 'ms'))
  const count = 8
  const ticks = Array.from({ length: count }, () => span(''))
  const guide = span('contact-guide')
  scale.append(...ticks, guide)
  return live(row('contact-ruler', label, scale), () => {
    pressed(all, selected(m).length === points(m).length)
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
    short('Bounce contacts', 'Bounce…', () => bounceContacts(m)),
    icon('Remove contact', 'close', () => remove(m)),
    gap(),
    tools
  )
  const [tap, band, copy, bounce, erase] = controls.children
  tap.disabled = band.disabled = n >= limits.contacts
  live(controls, () => {
    copy.disabled = n + selected(m).length > limits.contacts
    bounce.disabled = !bounceRoom(points(m), selected(m)).available
    bounce.title = bounce.disabled
      ? 'No room for another strike'
      : 'Repeat the selection with timing and gain'
    erase.disabled = n === selected(m).length
  })
  const lanes = live(
    div('contact-lanes', ruler(m, axis), ...points(m).map((_, i) => lane(m, i, axis))),
    frame
  )
  lanes.classList.toggle('single', n === 1)
  lanes.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || editor.session.pending || e.altKey || e.repeat) return
    const k = e.key.toLowerCase()
    if (k === 'a') select(m, index(m), 'all')
    else if (k === 'c') copySelection(m)
    else if (k === 'v') pasteSelection(m)
    else return
    e.preventDefault()
  })
  requestAnimationFrame(() => {
    if (lanes.isConnected) lanes.children[index(m) + 1].scrollIntoView({ block: 'nearest' })
  })
  return { track: div('contact-track', controls, lanes), axis }
}
