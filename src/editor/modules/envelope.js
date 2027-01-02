import { math } from '../../host/wasm/module.js'
import { drivenContour, inputContour } from '../../knf/patch/catalog.js'
import { $, div, row, span, gap } from '../fabric/elements.js'
import { menu } from '../fabric/controls.js'
import { symbol } from '../fabric/symbols.js'
import { resetGesture } from '../fabric/input.js'
import { canvas, plotPoint, fill } from '../fabric/plot.js'
import {
  bottom,
  top,
  bendFields,
  envelopeShape,
  envelopeLevel,
  envelopeTrace,
  stageAt,
  envelopeDrag
} from '../model/envelope_shape.js'
import { paths, clamp } from '../model/patch.js'
import { envelopePosition, releasePosition as release } from '../model/playhead.js'
import { partClock } from '../model/timing.js'
import { val, param, signal, part as viewPart, editor, tempo } from '../workspace/context.js'
import { choice, drag, number, pair, plotField, slides } from '../workspace/controls.js'
import { showParam } from '../workspace/readout.js'
import { namedStops } from '../workspace/stops.js'
import { live, motion, cursor, triggerAge } from '../workspace/live.js'

function duration(m) {
  const field = pair(m, 'duration')
  const help = 'Stretch the next hit after onset'
  field.title = help
  $('[data-control]', field).title = help
  return field
}

function start(m) {
  const field = choice(m, 'clock', { arrows: false })
  field.classList.add('envelope-start')
  if (m.kind === 'contour')
    live(field, (node) => {
      node.hidden = inputContour(m)
    })
  return field
}

function destinations(m) {
  const targets = new Set()
  for (const link of paths(editor.session.p, m.id)) {
    const part = viewPart(link.to)
    const timing = part?.amp.id === link.to && ['wait', 'length', 'duration'].includes(link.key)
    targets.add(timing ? null : part)
  }
  return targets
}

// one envelope can start at several different times. the compact contour
// and the time view follow the same sounding parts.
function track(plot, m, position, resolve, createHead) {
  const amp = m.kind === 'amp'
  const owner = amp ? viewPart(m.id) : null
  const receivers = amp ? null : destinations(m)
  const heads = []
  if (resolve) motion(plot, (info) => resolve(triggerAge(info, owner) >= 0 ? info.controls : null))

  cursor(plot, (info, projected, sampled) => {
    const elapsed = createHead ? sampled : projected
    let count = 0
    const show = (age, gate, beats, shift) => {
      if (age < 0) return
      const index = count++
      heads[index] ??= createHead ? createHead() : plot.handle('Time', 'locator')
      // a fresh attack should appear on its first frame.
      if (createHead) shift = Math.max(shift, -age / 2)
      const held = gate == null ? shift : Math.min(shift, Math.max(0, gate - age))
      const value = position(Math.max(0, age + shift), gate, info, beats + (held * tempo()) / 60000)
      heads[index](value, 0)
    }
    if (info.count && !drivenContour(m)) {
      if (amp) {
        const age = triggerAge(info, owner)
        if (age >= 0) show(age, info.timing[owner.id].gate, info.beats, elapsed)
      } else if (!m.clock || !receivers.size) {
        show(info.age, info.gate, info.beats, elapsed)
      } else {
        for (const part of receivers) {
          if (!part) {
            show(info.age, info.gate, info.beats, elapsed)
            continue
          }
          const age = triggerAge(info, part)
          if (age < 0) continue
          const onset = signal(part.amp, 'wait', info.controls)
          const time = info.timing[part.id]
          const duration = signal(part.amp, 'duration', info.controls)
          const local = partClock(age, time.gate, onset, duration)
          show(local.age, local.gate, time.beats, (elapsed * 100) / duration)
        }
      }
    }
    for (let i = count; i < heads.length; i++) heads[i](-1, 0)
  })
}

const matches = (x, y) =>
  x === y ||
  (x.a === y.a &&
    x.d === y.d &&
    x.s === y.s &&
    x.r === y.r &&
    x.attackBend === y.attackBend &&
    x.ease === y.ease &&
    x.curve === y.curve &&
    x.releaseBend === y.releaseBend)

const y = (level) => bottom - (bottom - top) * level

function trace(settings, gate) {
  let path = ''
  envelopeTrace(settings, (x, level) => (path += plotPoint(x, y(level))), gate)
  return path
}

function follower(plot, shape) {
  const path = plot.trace('played-envelope')
  const head = plot.handle('Level', 'sounding')
  let previous, from
  return (point) => {
    if (!point || point === -1) {
      if (previous) {
        path('')
        previous = undefined
      }
      return head(-1, 0)
    }
    const current = shape()
    const gate = point.gate ?? release(current)
    if (previous !== current || gate !== from) {
      path(trace(current, gate))
      previous = current
      from = gate
    }
    // reveal only the time actually played. the rest stays editable.
    path.element.style.clipPath = 'inset(0 ' + 100 * (1 - point.x) + '% 0 0)'
    envelopeLevel(current, gate, (level) => head(point.x, y(level(point.sample ?? point.x))))
  }
}

function editShape(g, m, shape, select) {
  function show(key, fine) {
    const p = param(m, key)
    const value = (control) => control.format(control.value, fine)
    const caption =
      key === 'd' ? 'D ' + value(p) + ' · S ' + value(param(m, 's')) : p.name + ' ' + value(p)
    g.text(caption)
  }

  const cue = g.handle('', 'node bend-point')
  const highlight = () => {
    const { a, d, r } = shape()
    const gate = release(shape())
    const stage = g.dataset.stage
    const x = { attackBend: a / 2, curve: a + d / 2, releaseBend: gate + r / 2 }[stage]
    if (x == null) return cue(-1, 0)
    envelopeLevel(shape(), gate, (level) => cue(x, y(level(x))))
  }
  cue(-1, 0)
  plotField(g, m, (point) => stageAt(shape(), point))
  const field = (e) => g.fieldAt({ x: e.clientX, y: e.clientY })
  resetGesture(g, field)
  g.addEventListener('pointermove', (e) => {
    if (e.buttons || !shape()) return
    const p = field(e)
    if (g.dataset.stage === p.key) return
    g.dataset.stage = p.key
    showParam(p)
    highlight()
  })
  g.addEventListener('pointerleave', () => {
    delete g.dataset.stage
    cue(-1, 0)
  })

  drag(
    g,
    'Shape envelope',
    (q) => {
      const key = stageAt(shape(), q)
      select?.(key)
      const start = new Map()
      show(key, q.ev.shiftKey)
      $('.legend', g).classList.toggle('right', q.x < 0.5)
      const move = (name, amount) => {
        const p = param(m, name)
        // discard travel past a limit so reversing moves the handle immediately.
        const position = clamp((start.get(name) ?? p.fraction()) + amount)
        start.set(name, position - amount)
        editor.session.update(m, name, p.at(position))
      }
      let resting = q.ev.pointerType === 'touch'
      const adjust = envelopeDrag(key, q.w, q.h, resting)
      return (point) => {
        if (resting && Math.hypot(point.dx * q.w, point.dy * q.h) < 5) return
        resting = false
        const field = adjust(point.dx * q.w, point.dy * q.h, point.ev.shiftKey, move)
        show(field || key, point.ev.shiftKey)
      }
    },
    (q, adjust) => adjust(q)
  )
  return highlight
}

function contour(m, select) {
  const g = canvas('Drag a point · Bend a segment ↕ · Time ↔', 'envelope')

  const area = g.trace('shade'),
    line = g.trace(),
    ha = g.handle('A'),
    hd = g.handle('D'),
    hr = g.handle('R')
  const shape = (controls) => {
    const point = (k) => param(m, k).fraction(signal(m, k, controls))
    return envelopeShape(point, (k) => signal(m, k, controls))
  }

  let saved, current
  const highlight = editShape(g, m, () => saved, select)
  live(g, () => {
    const next = shape()
    if (saved && matches(next, saved)) return
    saved = current = next
    const outline = trace(saved)
    line(outline)
    area(fill(outline))
    ha(saved.a, top)
    hd(saved.a + saved.d, saved.s)
    hr(release(saved) + saved.r, bottom)
    if (g.dataset.stage) highlight()
  })
  function play(controls) {
    if (!saved) return
    const next = controls?.[m.id] ? shape(controls) : saved
    if (!matches(next, current)) current = next
  }

  track(
    g,
    m,
    (age, gate, info) => {
      const local = partClock(
        age,
        gate,
        signal(m, 'wait', info.controls),
        m.kind === 'amp' ? signal(m, 'duration', info.controls) : 100
      )
      const times = {
        a: signal(m, 'a', info.controls),
        d: signal(m, 'd', info.controls),
        r: signal(m, 'r', info.controls)
      }
      return envelopePosition(local.age, local.gate, times, current)
    },
    play,
    () => follower(g, () => current)
  )
  return g
}

function bends(m, large) {
  const state = editor.view.together?.pages ?? editor.view.pages
  const keys = Object.keys(bendFields).filter((key) => !large || key !== 'ease')
  const label = span('')
  const select = menu('Envelope bend', choices, label, 'flat bend')
  select.append(symbol('down'))
  const line = row('pair', select, gap())
  let current

  function choose(key) {
    key = { a: 'attackBend', d: 'curve', r: 'releaseBend' }[key] || key
    if (!keys.includes(key) || key === current) return
    if (current) line.lastChild.remove()
    current = key
    if (key === 'curve') state.delete(m.id)
    else state.set(m.id, key)
    label.textContent = bendFields[key]
    line.append(number(m, key))
  }
  function choices() {
    return keys.map((key) => ({
      name: param(m, key).name,
      hint: param(m, key).format(),
      current: key === current,
      action: () => choose(key)
    }))
  }
  const saved = state.get(m.id)
  choose(keys.includes(saved) ? saved : 'curve')
  return { line, choose }
}

function controls(m, large = true) {
  const amp = m.kind === 'amp'
  const bend = bends(m, large)
  const graph = div('display', contour(m, bend.choose))
  const faders = row(large ? 'adsr' : 'env-slides', slides(m))
  const timing = amp ? [pair(m, 'length', 'Hold'), duration(m)] : [pair(m, 'wait', 'Delay')]
  const content = large
    ? row(
        'module-content',
        graph,
        faders,
        div('parameters', ...timing, bend.line, pair(m, 'ease', bendFields.ease))
      )
    : div('motion-envelope', graph, faders, row('extras', ...timing, bend.line))
  content.showField = bend.choose
  return content
}

// keep the last stroke on screen between played or auditioned notes.
function velocity(m) {
  const owner = viewPart(m.id)
  const output = editor.session.p.main
  const left = span(''),
    right = span('')
  const values = row('velocity-values', left, right)
  const db = (x) => (Math.round(200 * Math.log10(x)) / 10).toFixed(1)
  let played, lastGain, lastOut, preview

  function show(controls) {
    if (!played) return
    const gain = math.touch(played / 127, output.velocity, output.floor)
    const out = controls?.[m.id]
      ? signal(m, 'velocityOut', controls)
      : (preview ?? val(m, 'velocityOut'))
    if (gain === lastGain && out === lastOut) return
    lastGain = gain
    lastOut = out
    const amp = math.ampTouch(gain, out)
    left.textContent = db(amp)
    right.textContent = db(gain / amp)
  }
  function hear(info) {
    if (info && triggerAge(info, owner) < 0) return
    if (info) played = info.timing[owner.id].velocity
    show(info?.controls)
  }

  function compare(value, patch, info) {
    preview = value
    hear(info)
  }

  const strip = namedStops(m, 'velocityOut', ['Amp', 'Out'], compare, { assigned: true })
  const title = span('kf-caption', 'Velocity', span('velocity-unit', ' dB'))
  const box = div('amp-velocity', title, strip, values)
  values.title = 'Velocity gain at Amp and Part out'
  live(box, () => show())
  return motion(box, hear)
}

export const envelope = { start, track, controls, duration, velocity }
