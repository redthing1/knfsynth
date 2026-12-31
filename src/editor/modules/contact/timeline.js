import { limits } from '../../../knf/patch/catalog.js'
import { div, row, span, pressed, short, icon, gap, $ } from '../../fabric/elements.js'
import { onContext } from '../../fabric/menu.js'
import { freq, ms } from '../../fabric/parameter.js'
import { canvas, curve } from '../../fabric/plot.js'
import { contact } from '../../model/contact.js'
import { bounceRoom } from '../../model/contact_bounce.js'
import { capture, dragGroup, shape } from '../../model/contact_group.js'
import { positions } from '../../model/contact_surface.js'
import { notes } from '../../model/notes.js'
import { clamp } from '../../model/patch.js'
import { editor, contactSelection, val } from '../../workspace/context.js'
import { choice, drag } from '../../workspace/controls.js'
import { refresh, live, activePlot } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { bounceContacts } from './bounce.js'
import { contactMenu } from './menu.js'
import { handPosition } from './rake.js'
import { grainSequence, windowControls, windowPath } from './windows.js'
import { copySelection, pasteSelection } from './clipboard.js'
import {
  listenContacts,
  contactShapes,
  performance,
  raking,
  distribute,
  points,
  name,
  index,
  selected,
  select,
  add,
  rename,
  remove,
  measure,
  travel
} from './state.js'

function trackMenu(m, lane, i, axis, receiver) {
  onContext(lane, (target, pos) => {
    const r = $('.plot', lane).getBoundingClientRect()
    const at = ((pos?.x - r.x) / r.width) * axis.span + axis.left
    return contactMenu(m, receiver, i, lane, pos, pos?.x >= r.x ? at : undefined)
  })
}

function gesture(m, g, i, axis, geometry) {
  const mode = (q) => {
    if (axis.rake) return 'ridge'
    if (axis.grains) return 'place'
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
      const origin = capture(points(m), selected(m), axis.rake)
      return { origin, mode: mode(q) }
    },
    (q, held) => {
      const offset = travel(q, held)
      if (!offset) return
      const dt = offset.dx * axis.span
      const dy = offset.dy
      const { origin, mode } = held
      const group = origin.rows.length > 1 || axis.rake
      const edit = group
        ? dragGroup(origin, i, mode, dt, dy)
        : contact.move(origin.rows[0], mode, dt, dy)
      editor.session.reshape(m, (x) => {
        if (group) shape(x, origin, edit)
        else Object.assign(x[i], edit)
      })
      const p = points(m)[i]
      if (axis.rake) {
        axis.guide = p.place
        read(name(m, i), +p.place.toFixed(1) + '% · ' + +p.level.toFixed(1) + '%')
        return
      }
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

function lane(m, i, axis, { receiver, preview, pitched, take }) {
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
      const mode = e.shiftKey ? 'range' : e.metaKey || e.ctrlKey ? 'toggle' : 'one'
      select(m, i, mode)
      if (mode === 'one') preview()
    },
    'contact-name'
  )
  identify.title = 'Tap to hear · Shift for range'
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
    if (!e.shiftKey && next !== i) preview()
    const scroll = identify.closest('.contact-lanes')
    const target = scroll.children[next + 1]
    $('.contact-name', target).focus({ preventScroll: true })
    target.scrollIntoView({ block: 'nearest' })
  })

  const g = canvas(
    axis.rake || take
      ? 'Drag for position and gain'
      : 'Drag the tip for length · Alt-drag for rise',
    axis.rake ? 'contact-envelope ridge' : 'contact-envelope'
  )
  const area = g.trace('shade'),
    line = g.trace('main-line')
  const floor = 0.91
  const tip = g.handle(null, 'node tap-peak')
  const edge = !axis.rake && !take && g.handle(null, 'node tap-tail')
  const base = g.trace('contact-bottom')
  const guide = g.trace('contact-cursor')
  const geometry = {}
  gesture(m, g, i, axis, geometry)
  g.addEventListener('pointerdown', () => identify.focus({ preventScroll: true }))
  const node = row('contact-lane', row('contact-label', toggle, identify), g)
  listenContacts(node, m, receiver, () => i)
  trackMenu(m, node, i, axis, receiver)
  return live(node, () => {
    const p = points(m)[i]
    const active = selected(m).includes(i)
    pressed(toggle, active)
    pressed(identify, active)
    node.classList.toggle('active', active)
    node.classList.toggle('band', !take && !!p.width)
    tip.element.classList.toggle('negative', !take && p.level < 0)
    const title = name(m, i)
    if (value.textContent !== title) {
      value.textContent = title
      identify.setAttribute('aria-label', 'Select ' + title)
      toggle.setAttribute('aria-label', 'Include ' + title)
    }
    const caption = !take
      ? freq(p.hz)
      : pitched()
        ? notes.format(p.hz)
        : axis.rake
          ? +axis.places[i].toFixed(1) + '%'
          : ms(p.at)
    const skipped = axis.grains && p.level && !axis.grains.rows[i].active
    const hint = skipped ? 'Skipped' : caption
    if (detail.textContent !== hint) detail.textContent = hint
    g.classList.toggle('skipped', !!skipped)
    const x = (t) => (t - axis.left) / axis.span
    const mark = x(axis.guide) * 360
    guide(axis.guide == null ? '' : 'M' + mark + ' 0V100')
    if (axis.rake) {
      const place = axis.places[i] * 0.01
      const y = floor - 0.79 * Math.sqrt(Math.abs(p.level) * 0.01)
      line('M' + place * 360 + ' 91V' + y * 100)
      tip(place, y)
      return
    }
    if (axis.grains) {
      const grain = windowPath(axis.grains, i, x)
      area(grain.outline)
      line(grain.mark)
      tip(grain.start, grain.top)
      return
    }
    const shape = measure(m, p)
    const { at, rise, decay, steps, samples } = shape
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
  const label = row(
    'contact-label',
    all,
    choice(m, 'clock', { arrows: false }),
    gap(),
    span('contact-unit', axis.rake ? '%' : 'ms')
  )
  const count = axis.rake ? 10 : 8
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
      guide.textContent = axis.rake ? +axis.guide.toFixed(1) + '%' : +axis.guide.toFixed(2) + ' ms'
    }
    for (const [i, tick] of ticks.entries()) {
      const t = +(axis.left + (axis.span * i) / count).toFixed(2)
      if (tick.textContent !== String(t)) tick.textContent = t
    }
  })
}

function timeAxis(m, take) {
  const view = contactSelection(m)
  const axis = { left: 0, span: 1, hold: false }
  const focusTime = (p) => (take ? p.at : p.at + p.rise)
  let previous
  function frame() {
    if (take) {
      const info = performance(m)
      const hits = contactShapes(m, info)
      const player = Object.fromEntries(windowControls.map((key) => [key, val(take, key)]))
      axis.grains = grainSequence(hits, player, info.rate, hits[0].time)
    }
    if (axis.hold) return
    const length = axis.grains?.length ?? contact.total(points(m))
    const full = Math.max(10, length * 1.08)
    axis.full = full
    const target = Math.max(1, full / (view.zoom || 1))
    const unit = 10 ** Math.floor(Math.log10(target / 8))
    const step = Math.ceil(target / (4 * unit)) * 0.5
    axis.span = step * unit * 8
    if (previous !== index(m)) {
      const peak = focusTime(points(m)[index(m)])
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
    const focus = focusTime(points(m)[index(m)])
    const x = clamp((focus - axis.left) / axis.span, 0.1, 0.8)
    view.zoom = d ? clamp((view.zoom || 1) * d, 1, Math.min(128, axis.full)) : 1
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

function surfaceAxis(m) {
  const axis = { rake: true, left: 0, span: 100 }
  return {
    axis,
    frame: () => {
      axis.places = positions(points(m))
    },
    tools: choice(m, 'direction', { arrows: false })
  }
}

export function timeline(m, sound) {
  const { axis, frame, tools } = raking(m) ? surfaceAxis(m) : timeAxis(m, sound.take)
  frame()
  const n = points(m).length
  const controls = row(
    'contact-actions',
    short('Add tap', '+ Tap', () => add(m, 'tap')),
    short('Add noise band', '+ Band', () => add(m, 'band')),
    short('Duplicate contact', 'Duplicate', () => add(m, 'copy')),
    axis.rake
      ? short('Space contacts evenly', 'Space evenly', () => distribute(m))
      : short('Bounce contacts', 'Bounce…', () => bounceContacts(m)),
    icon('Remove contact', 'close', () => remove(m)),
    gap(),
    tools
  )
  const [tap, band, copy, repeat, erase] = controls.children
  band.hidden = !!sound.take
  tap.disabled = band.disabled = n >= limits.contacts
  live(controls, () => {
    copy.disabled = n + selected(m).length > limits.contacts
    if (axis.rake) repeat.disabled = n < 2
    else {
      repeat.disabled = !bounceRoom(points(m), selected(m)).available
      repeat.title = repeat.disabled
        ? 'No room for another strike'
        : 'Repeat the selection with timing and gain'
    }
    erase.disabled = n === selected(m).length
  })
  const lanes = div(
    'contact-lanes',
    ruler(m, axis),
    ...points(m).map((_, i) => lane(m, i, axis, sound))
  )
  lanes.classList.toggle('single', n === 1)
  if (axis.rake) {
    lanes.classList.add('raking')
    const hand = (info) =>
      lanes.style.setProperty('--ridge-hand', handPosition(m, info) * 100 + '%')
    activePlot(lanes, m, hand)
    live(lanes, () => {
      frame()
      hand()
    })
  } else live(lanes, frame)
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
