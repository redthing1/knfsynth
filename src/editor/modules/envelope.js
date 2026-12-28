import { math } from '../../host/wasm/module.js'
import { $, div, row } from '../fabric/elements.js'
import { resetGesture } from '../fabric/input.js'
import { canvas, curve, fill } from '../fabric/plot.js'
import { bottom, top, envelopeShape, stageAt, envelopeDrag } from '../model/envelope_shape.js'
import { paths } from '../model/patch.js'
import { envelopePosition, releasePosition as release } from '../model/playhead.js'
import { partClock } from '../model/timing.js'
import { val, param, signal, part as viewPart, editor, tempo } from '../workspace/context.js'
import { choice, drag, pair, plotField, slides } from '../workspace/controls.js'
import { live, motion, cursor, triggerAge } from '../workspace/live.js'

function duration(m) {
  const field = pair(m, 'duration')
  const help = 'Next strike · stretch the envelope, hold and one-shot motion after onset'
  field.title = help
  $('[data-control]', field).title = help
  return field
}

function start(m) {
  const field = choice(m, 'clock', { arrows: false })
  field.classList.add('envelope-start')
  field.title =
    'Start at key press or with each destination part · onset, hold and duration follow the key'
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

  cursor(plot, (info, elapsed) => {
    let count = 0
    const show = (age, gate, beats, shift) => {
      if (age < 0) return
      const index = count++
      heads[index] ??= createHead ? createHead() : plot.handle('Time', 'locator')
      const value = position(
        Math.max(0, age + shift),
        gate,
        info,
        beats + (shift * tempo()) / 60000
      )
      heads[index](value, 0)
    }
    if (info.count) {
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
  x === y || (x.a === y.a && x.d === y.d && x.s === y.s && x.r === y.r && x.b === y.b)

function graph(shape, gate, draw) {
  const { a, d, s, r, b } = shape
  const env = { a, d, s: ((bottom - s) / (bottom - top)) * 100, r, curve: b }
  return math.traceEnvelope(env, (sample) => draw((x) => bottom - (bottom - top) * sample(x, gate)))
}

function trace(settings) {
  const { a, d, r } = settings
  const start = release(settings)
  return graph(settings, start, (level) => {
    const decay = curve(64, level, a, a + d)
    const rel = curve(48, level, start, start + r)
    return 'M0 92.5 ' + decay.replace('M', 'L') + rel.replace('M', 'L') + 'L360 92.5'
  })
}

function follower(plot, shape) {
  const head = plot.handle('Level', 'sounding')
  return (point) => {
    if (!point || point === -1) return head(-1, 0)
    graph(shape(), point.gate ?? 2, (level) => head(point.x, level(point.sample ?? point.x)))
  }
}

function editShape(g, m, shape) {
  function show(key) {
    const p = param(m, key)
    const caption =
      key === 'd' ? 'D ' + p.format() + ' · S ' + param(m, 's').format() : p.name + ' ' + p.format()
    g.text(caption)
  }

  plotField(g, m, (point) => stageAt(shape(), point))
  resetGesture(g, (e) => g.fieldAt({ x: e.clientX, y: e.clientY }))

  drag(
    g,
    'Shape envelope',
    (q) => {
      const key = stageAt(shape(), q)
      const start = new Map()
      show(key)
      $('.legend', g).classList.toggle('right', q.x < 0.5)
      const move = (name, amount) => {
        const p = param(m, name)
        if (!start.has(name)) start.set(name, p.fraction())
        editor.session.update(m, name, p.at(start.get(name) + amount))
      }
      const adjust = envelopeDrag(key, q.w, q.h)
      let resting = q.ev.pointerType === 'touch'
      return (point) => {
        if (resting && Math.hypot(point.dx * q.w, point.dy * q.h) < 5) return
        resting = false
        adjust(point.dx * q.w, point.dy * q.h, point.ev.shiftKey, move)
        show(key)
      }
    },
    (q, adjust) => adjust(q)
  )
}

function contour(m) {
  const g = canvas(
    'Drag the handles or bend the decay curve · Shift for fine adjustment',
    'envelope'
  )

  const base = g.trace('base-line'),
    area = g.trace('shade'),
    line = g.trace(),
    ha = g.handle('A'),
    hd = g.handle('D'),
    hr = g.handle('R')
  const shape = (controls) => {
    const point = (k) => param(m, k).fraction(signal(m, k, controls))
    return envelopeShape(point, signal(m, 'curve', controls))
  }

  // the handles stay on the editable shape. only the solid curve follows
  // the sounding note, including the time scale used by its playhead.
  let saved, current, original
  function draw(path) {
    line(path)
    area(fill(path))
  }
  live(g, () => {
    const next = shape()
    if (saved && matches(next, saved)) return
    saved = current = next
    original = trace(saved)
    base('')
    draw(original)
    ha(saved.a, top)
    hd(saved.a + saved.d, saved.s)
    hr(release(saved) + saved.r, bottom)
  })
  function play(controls) {
    if (!saved) return
    const next = controls?.[m.id] ? shape(controls) : saved
    if (matches(next, current)) return
    current = next
    const shifted = !matches(next, saved)
    base(shifted ? original : '')
    draw(shifted ? trace(next) : original)
  }
  editShape(g, m, () => saved)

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

function controls(m, large) {
  const amp = m.kind === 'amp'
  const graph = div('display', contour(m))
  const faders = row(large || amp ? 'adsr' : 'env-slides', slides(m))
  if (!large && amp) return row('module-content', graph, faders)

  const timing = amp ? [pair(m, 'length', 'Hold'), duration(m)] : [pair(m, 'wait', 'Delay')]
  const bend = pair(m, 'curve', 'Bend')
  if (large) return row('module-content', graph, faders, div('parameters', ...timing, bend))
  graph.append(row('extras', ...timing, bend))
  return row('mod-mid', graph, faders)
}

export const envelope = { start, track, controls, duration }
