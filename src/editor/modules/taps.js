import { math } from '../../host/wasm/module.js'
import { delayTaps, effectTaps, tapParams } from '../../knf/patch/catalog.js'
import { plotAxis } from '../fabric/adjustment.js'
import { div, el, row, span, gap, glyph, icon, mark, pressed, short } from '../fabric/elements.js'
import { openMenu } from '../fabric/menu.js'
import { ms } from '../fabric/parameter.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { usesTap } from '../model/assignment.js'
import { outletMeter } from '../model/levels.js'
import { clamp } from '../model/patch.js'
import { tapGrid } from '../model/timing.js'
import { editor, param } from '../workspace/context.js'
import { axisMotion, choice, drag, pair, plotField } from '../workspace/controls.js'
import { tap, followMonitor } from '../workspace/listening.js'
import { live, motion, refresh } from '../workspace/live.js'
import { chooseTaps, hasTapPatterns, tapTitle } from '../workspace/tap_picker.js'
import { plotHandles } from './handles.js'
import { delayRuler } from './delay.js'
import { freeze } from './feedback.js'

const outlets = effectTaps.echo.slice(-delayTaps.length)
const left = 0.05
const unitX = (1 - 2 * left) / 100
const height = 0.74
const baseY = (1 + height) / 2
const x = (at) => left + unitX * at
const rows = { level: 'Level', pan: 'Pan', tune: 'Tune' }
const fields = Object.keys(rows)
const y = (field, value = field.value) => baseY - height * field.fraction(value)

// Use the actual positions on the ruler. A triplet and a straight
// eighth can sit much closer together than the other stops.
function timeAt(value, stops, radius) {
  const time = clamp(value, 0, 100)
  const nearest = stops.reduce((a, b) => (Math.abs(b - time) < Math.abs(a - time) ? b : a))
  return Math.abs(nearest - time) <= radius ? nearest : time
}

// New taps sit in the longest rest. On ties start at the left.
function space(points, count) {
  const times = points.map((p) => p.at?.value ?? 100).sort((a, b) => a - b)
  let last = 0,
    width = 0,
    middle = 0
  for (const time of times) {
    if (time - last > width) {
      width = time - last
      middle = last + width / 2
    }
    last = time
  }
  const tick = (100 * Math.round((middle * count) / 100)) / count
  return Math.abs(tick - middle) < width / 2 ? tick : middle
}

function place(p, time, row = 'level', value = 60) {
  p.at.set(time)
  p.level.set(row === 'level' ? Math.max(5, value) : 60)
  p.pan.set(row === 'pan' ? value : 0)
  p.tune.set(row === 'tune' ? Math.round(value) : 0)
}

export function taps(m) {
  const s = editor.session
  const state = editor.view.frames
  const id = m.id + '.taps'
  const tuned = delayTaps.some((t) => s.val(m, t.level) && s.val(m, t.tune))
  let axis = state[id]?.axis || (tuned ? 'tune' : 'level')
  const plot = canvas('', 'delay-taps')
  const meter = outletMeter(m, delayTaps.length)
  const levels = plot.trace('tap-energy')
  const zero = plot.trace('base-line')
  const grid = plot.trace('gate-line')
  const points = delayTaps.map((keys, index) => {
    const { at, name } = keys
    const number = span('', at ? index + 1 : glyph('reset'))
    const pitch = span('')
    const button = el('button', 'node filter-point', number, pitch)
    button.type = 'button'
    button.setAttribute('aria-label', 'Edit ' + m.name + ' · ' + name)
    const solo = tap(m, outlets[index])
    solo.append(span('', name))
    const axes = fields.map((key) =>
      short('Draw ' + rows[key].toLowerCase(), rows[key], () => select(p, key), 'tap-axis')
    )
    const p = {
      axes,
      number,
      pitch,
      index,
      keys,
      solo,
      at: at && param(m, at),
      ...Object.fromEntries(fields.map((key) => [key, param(m, keys[key])])),
      fields: [
        at ? pair(m, at, 'At') : m.fx.length && choice(m, 'tapAfter', { arrows: false }),
        ...fields.map((key, i) => pair(m, keys[key], axes[i]))
      ].filter(Boolean),
      bar: plot.trace('tap-level'),
      handle: plot.handle(name, button),
      playing: plot.handle('', 'node played')
    }
    button.addEventListener('click', () => select(p))
    return p
  })
  const used = (p) => usesTap(s, m, p.keys)
  const free = () => points.find((p) => !used(p))
  let current = points.find((p) => p.index === state[id]?.index && used(p)) ?? points.find(used)
  const shown = []
  const handles = plotHandles(plot, shown, (p) => ({
    x: x(p.at?.value ?? 100),
    y: y(p[axis])
  }))

  // Rack navigation measures this card before its first paint.
  function showFields() {
    for (const p of points) {
      p.solo.hidden = p !== current
      for (const field of p.fields) field.hidden = p !== current
    }
  }
  showFields()

  function select(p, field = axis) {
    current = p
    axis = field
    state[id] = { index: p.index, axis }
    showFields()
    followMonitor(m, outlets, outlets[p.index])
    refresh()
  }

  const add = icon('Add a tap', 'plus', () => {
    const p = free()
    if (!p) return
    s.begin('Add tap')
    place(p, space(points.filter(used), tapGrid(s, m).count))
    s.finish()
    select(p)
  })
  const remove = icon('Silence tap', 'minus', () => {
    current.level.set(0)
    if (!used(current)) select(points.find(used))
  })
  let times
  const stamp = span('')
  function duration(at) {
    const a = ms(10 * at * times[0])
    const b = ms(10 * at * times[1])
    if (a === b) return a
    const unit = a.indexOf(' ')
    return (b.endsWith(a.slice(unit)) ? a.slice(0, unit) : a) + ' / ' + b
  }
  const position = short(
    'Place tap',
    stamp,
    () => {
      const p = current.at
      const stops = p.detents
      const items = stops.map((v) => ({ name: p.format(v), hint: duration(v) }))
      const index = stops.findIndex((v) => p.clamp(v) === p.value)
      openMenu(position, 'Tap position', items, index, (i) => p.set(stops[i]), {
        columns: 2,
        focus: Math.max(0, index)
      })
    },
    'key tap-time'
  )
  position.setAttribute('aria-haspopup', 'listbox')
  position.setAttribute('aria-expanded', 'false')
  position.append(glyph('down'))
  const patterns = icon(tapTitle, 'note', () => chooseTaps(patterns, m), 'icon tap-patterns')
  patterns.append(span('', 'Patterns'))
  patterns.setAttribute('aria-haspopup', 'dialog')
  patterns.setAttribute('aria-expanded', 'false')
  const tools = row(
    'tap-tools',
    points.map((p) => p.solo),
    position,
    gap(),
    patterns,
    remove,
    add,
    freeze(m)
  )
  const body = row(
    'module-content tap-editor',
    div('display', plot, tools),
    div(
      'parameters',
      points.flatMap((p) => p.fields)
    )
  )
  body.showField = (key) => {
    const p = points.find(({ keys }) => tapParams(keys).includes(key === 'tapAfter' ? null : key))
    if (p)
      select(
        p,
        fields.find((row) => p.keys[row] === key)
      )
  }

  const paint = delayRuler(m, (values, bpm, held) => {
    times = held || math.echo({ ...values, feedback: 0 }, bpm)
    const text = duration(current.at ? values[current.keys.at] : 100)
    if (stamp.textContent !== text) stamp.textContent = text
    for (const p of shown) {
      const at = p.at ? values[p.keys.at] : 100,
        value = values[p.keys[axis]]
      p.position = x(at)
      p.playing(p.position, y(p[axis], value))
      p.playing.element.hidden =
        Math.abs(value - p[axis].value) < 0.0001 && Math.abs(at - (p.at?.value ?? 100)) < 0.0001
    }
  })

  let divisions
  live(body, () => {
    const { count } = tapGrid(s, m)
    if (divisions !== count) {
      grid(
        Array.from(
          { length: count + 1 },
          (_, i) => plotPoint(x((100 * i) / count), 0, true) + 'V100'
        ).join('')
      )
      divisions = count
    }
    mark(plot, 'Tap to add · Time ↔ · ' + rows[axis] + ' ↕')
    zero(axis === 'level' ? '' : 'M0 50H360')
    const tuning = axis === 'tune'
    plot.classList.toggle('tuning', tuning)
    shown.length = 0
    for (const p of points) {
      const chosen = current === p
      const visible = chosen || used(p)
      if (visible) shown.push(p)
      if (chosen) p.axes.forEach((b, i) => pressed(b, fields[i] === axis))
      p.number.hidden = tuning
      p.pitch.hidden = !tuning
      if (tuning && visible) {
        const st = Math.round(p.tune.value)
        const label = (st > 0 ? '+' : '') + st
        if (p.pitch.textContent !== label) p.pitch.textContent = label
      }
      const h = p.handle.element
      h.hidden = !visible
      pressed(h, chosen)
      h.classList.toggle('selected', chosen)
      h.classList.toggle('off', !chosen && !p.level.value)
      if (!visible) p.playing.element.hidden = true
      const start = plotPoint(x(p.at?.value ?? 100), y(p[axis]), true)
      p.bar(visible ? start + (axis === 'level' ? 'V94' : 'V50') : '')
      p.bar.element.classList.toggle('selected', chosen)
    }
    handles.position(tuning ? 23 : 0)
    position.disabled = !current.at
    patterns.disabled = !hasTapPatterns(s, m)
    add.disabled = !free()
    remove.disabled = !current.level.value
    paint(editor.audio?.info, true)
  })
  motion(plot, (info) => {
    paint(info)
    const peaks = meter(info)
    let d = ''
    for (const p of shown) {
      const height = Math.round(peaks[p.index])
      if (height) d += plotPoint(p.position, 1, true) + 'v-' + height
    }
    levels(d)
  })

  handles.listen(
    m,
    outlets,
    () => current,
    (index) => select(points[index])
  )
  const hit = (q) => {
    const point = handles.closest(current, q)
    return Math.abs(point.grip.x - q.x) * q.w < 12 ? point : null
  }
  plotField(plot, m, (q) => hit(q)?.keys[axis])
  drag(
    plot,
    'Draw delay taps',
    (q) => {
      const found = hit(q)
      const p = found ?? free()
      if (!p) return false
      select(p)
      const snap = s.val(m, 'sync') ? 100 : 6 / (q.w * unitX)
      const move = axisMotion(m, q, p.keys.at || p.keys[axis], p.keys[axis], (key, field) => {
        if (key !== p.keys.at) {
          const travel = Math.max(q.h * height, axis === 'tune' ? 240 : 72)
          const shift = plotAxis(field, q.h, travel)
          return (d) => shift(-d.dy, d.travel('y').fine)
        }
        const stops = field.positions([0, ...field.detents, 100])
        let at = field.value,
          slow = false
        return (d) => {
          const { stepX, fine } = d.travel('x')
          if (slow !== fine) at = field.value
          slow = fine
          at = clamp(at + stepX / unitX, 0, 100)
          field.set(fine ? at : timeAt(at, stops, snap))
        }
      })
      let adding = !found
      return (d) => {
        if (adding) {
          const at = timeAt((q.x - left) / unitX, p.at.detents, q.ev.shiftKey ? 0 : snap)
          place(p, at, axis, p[axis].at((baseY - q.y) / height))
          adding = false
        }
        move(d)
      }
    },
    (q, move) => move(q),
    () => refresh()
  )
  return body
}
