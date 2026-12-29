import { math } from '../../host/wasm/module.js'
import { delayTaps, effectTaps } from '../../knf/patch/catalog.js'
import { plotAxis } from '../fabric/adjustment.js'
import { div, el, row, span, gap, glyph, icon, pressed, short } from '../fabric/elements.js'
import { openMenu } from '../fabric/menu.js'
import { ms } from '../fabric/parameter.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { usesTap } from '../model/assignment.js'
import { clamp } from '../model/patch.js'
import { tapGrid } from '../model/timing.js'
import { editor, param } from '../workspace/context.js'
import { choice, drag, pair, plotField } from '../workspace/controls.js'
import { tap, followMonitor } from '../workspace/listening.js'
import { live, motion, refresh } from '../workspace/live.js'
import { showParam } from '../workspace/readout.js'
import { chooseRhythm, rhythmTitle } from '../workspace/rhythm_picker.js'
import { plotHandles } from './handles.js'
import { delayRuler } from './delay.js'
import { freeze } from './feedback.js'

const outlets = effectTaps.echo.slice(-delayTaps.length)
const x = (at) => 0.05 + 0.009 * at
const y = (level) => 0.88 - 0.0074 * level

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

function place(p, time, gain) {
  p.at.set(time)
  p.level.set(gain)
  p.pan.set(0)
}

export function taps(m) {
  const s = editor.session
  const plot = canvas('Tap to add · Time ↔ · Level ↕', 'delay-taps')
  const grid = plot.trace('gate-line')
  const points = delayTaps.map((keys, index) => {
    const { at, level, pan, name } = keys
    const button = el('button', 'node filter-point', at ? index + 1 : glyph('reset'))
    button.type = 'button'
    button.setAttribute('aria-label', 'Edit ' + m.name + ' · ' + name)
    const solo = tap(m, outlets[index])
    solo.append(span('', name))
    const p = {
      index,
      keys,
      solo,
      at: at && param(m, at),
      level: param(m, level),
      pan: param(m, pan),
      fields: [
        at ? pair(m, at, 'At') : m.fx.length && choice(m, 'tapAfter', { arrows: false }),
        pair(m, level, 'Level'),
        pair(m, pan, 'Pan')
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
  const state = editor.view.frames
  const id = m.id + '.taps'
  let current = points.find((p) => p.index === state[id] && used(p)) ?? points.find(used)
  const shown = []
  const handles = plotHandles(plot, shown, (p) => ({
    x: x(p.at?.value ?? 100),
    y: y(p.level.value)
  }))

  function select(p) {
    current = p
    state[id] = p.index
    followMonitor(m, outlets, outlets[p.index])
    refresh()
  }

  const add = icon('Add a tap', 'plus', () => {
    const p = free()
    if (!p) return
    s.begin('Add tap')
    place(p, space(points.filter(used), tapGrid(s, m).count), 60)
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
  const rhythm = icon(rhythmTitle, 'note', () => chooseRhythm(rhythm, m))
  rhythm.setAttribute('aria-haspopup', 'dialog')
  rhythm.setAttribute('aria-expanded', 'false')
  const tools = row(
    'tap-tools',
    points.map((p) => p.solo),
    position,
    gap(),
    rhythm,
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
    const p = points.find(({ keys }) => [keys.at ?? 'tapAfter', keys.level, keys.pan].includes(key))
    if (p) select(p)
  }

  const paint = delayRuler(m, (values, bpm, held) => {
    times = held || math.echo({ ...values, feedback: 0 }, bpm)
    const text = duration(current.at ? values[current.keys.at] : 100)
    if (stamp.textContent !== text) stamp.textContent = text
    for (const p of shown) {
      const at = p.at ? values[p.keys.at] : 100,
        level = values[p.keys.level]
      p.playing(x(at), y(level))
      p.playing.element.hidden = level === p.level.value && at === (p.at?.value ?? 100)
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
    shown.length = 0
    for (const p of points) {
      const chosen = current === p
      const visible = chosen || used(p)
      if (visible) shown.push(p)
      for (const f of [p.solo, ...p.fields]) f.hidden = !chosen
      const h = p.handle.element
      h.hidden = !visible
      pressed(h, chosen)
      h.classList.toggle('selected', chosen)
      if (!visible) p.playing.element.hidden = true
      p.bar(visible ? plotPoint(x(p.at?.value ?? 100), y(p.level.value), true) + 'V94' : '')
      p.bar.element.classList.toggle('selected', chosen)
    }
    handles.position()
    position.disabled = !current.at
    rhythm.disabled = !s.p.seq.events.length
    add.disabled = !free()
    remove.disabled = !current.level.value
    paint(editor.audio?.info, true)
  })
  motion(plot, (info) => paint(info))

  const hit = (q) => {
    const point = handles.closest(current, q)
    return Math.abs(point.grip.x - q.x) * q.w < 12 ? point : null
  }
  plotField(plot, m, (q) => hit(q)?.keys.level)
  drag(
    plot,
    'Draw delay taps',
    (q) => {
      let point = hit(q)
      const adding = !point
      point ??= free()
      if (!point) return false
      select(point)
      const shift = point.at && plotAxis(point.at, q.w, 0.9 * q.w)
      const gain = plotAxis(point.level, q.h, 0.74 * q.h)
      let first = adding
      return (move) => {
        const { fine } = move.travel()
        if (first) {
          const at = clamp((move.x - 0.05) / 0.009, 0, 100)
          const time = !fine && point.at.detents.find((t) => Math.abs(x(t) - move.x) * q.w < 6)
          place(point, time || at, clamp((0.88 - move.y) / 0.0074, 5, 100))
          first = false
        }
        if (shift) shift(move.dx, fine)
        gain(-move.dy, fine)
        showParam(
          shift && Math.abs(move.dx * q.w) >= Math.abs(move.dy * q.h) ? point.at : point.level
        )
      }
    },
    (q, move) => move(q),
    () => refresh()
  )
  return body
}
