import { math } from '../../host/wasm/module.js'
import { ms } from '../fabric/parameter.js'
import { canvas, curve, fill } from '../fabric/plot.js'
import { read } from '../model/patch.js'
import { envelopeStages, envelopeTimes } from '../model/timing.js'
import { timeChange, timeHandles, timeTarget } from '../model/time_handles.js'
import { envelope } from '../modules/envelope.js'
import { envelopeTrail } from '../modules/envelope/trail.js'
import { editor, param, signal, val } from '../workspace/context.js'
import { drag, plotField } from '../workspace/controls.js'
import { live } from '../workspace/live.js'
import { read as viewRead } from '../workspace/readout.js'

function events(m, scope) {
  return envelopeTimes(m, (key) => read(editor.session.p, m, key, scope), editor.view.hold)
}

// include the exact onset, peak and release even on a subpixel attack.
// when inspecting Hold, show the portion of the envelope it interrupts.
function outline(points, axis, tail = false) {
  const { wait, a, d, gate, r } = points
  const peak = wait + a
  const end = peak + d
  const stop = Math.min(axis, gate + r)
  const times = tail
    ? [gate, Math.min(axis, Math.max(peak, gate)), Math.min(axis, end)]
    : [0, wait, peak, end, gate, stop].filter((t) => t <= stop).sort((a, b) => a - b)
  const release = tail ? axis : gate

  return math.traceEnvelope(points, (sample) => {
    let path = ''
    const level = (x) => 0.91 - 0.82 * sample(x * axis, release)
    for (let i = 1; i < times.length; i++) {
      const from = times[i - 1],
        to = times[i]
      if (to <= from) continue
      const segment = curve(88, level, from / axis, to / axis)
      path += path ? segment.replace('M', 'L') : segment
    }
    return path
  })
}

function followTime(plot, m, base, axis) {
  let shape
  // until key-up the note sustains to the edge of the ruler.
  const draw = (stages, gate) => outline({ ...stages, gate }, axis)
  envelope.track(
    plot,
    m,
    (age, gate) => {
      if (
        !shape ||
        shape.wait > axis ||
        age < shape.wait ||
        (gate != null && age >= gate + shape.r)
      )
        return null
      return { x: age / axis, shape, gate: gate ?? axis }
    },
    (controls) => {
      shape = controls && envelopeStages(m, (key) => signal(m, key, controls))
    },
    () => {
      const locator = plot.handle('Time', 'locator')
      return envelopeTrail(plot, base, draw, (x) => locator(x, 0))
    }
  )
}

export function timeGraph(m, part) {
  const { session: s, view: v } = editor
  const n = canvas('Move the start or drag a handle', 'time-graph')
  const ref = n.trace('base-line')
  const area = n.trace('shade')
  const line = n.trace()
  const gateLine = n.trace('gate-line')
  const handles = {
    wait: n.handle('Start', 'node delay'),
    a: n.handle('Attack'),
    d: n.handle('Decay'),
    r: n.handle('Release')
  }
  if (part) handles.length = n.handle('Hold', 'node hold-point')
  let points
  const remainder = part && n.trace('hold-remainder')
  live(n, () => {
    const scope = s.scopeFor(m)
    const settings = events(m, scope)
    const path = outline(settings, v.zoom)
    const x = (settings.gate / v.zoom) * 360
    gateLine(x <= 360 ? 'M' + x + ' 0v100' : '')
    line(path)
    area(fill(path))
    ref(scope ? outline(events(m, ''), v.zoom) : '')
    points = timeHandles(settings, v.zoom, !!part)
    for (const [key, place] of Object.entries(handles)) place(...(points[key] ?? [-1, 0]))
    if (part) {
      const interrupted = settings.gate < settings.wait + settings.a + settings.d
      remainder(interrupted && x < 360 ? outline(settings, v.zoom, true) : '')
      n.classList.toggle('fixed-hold', val(m, 'length') > 0)
      n.classList.toggle('spent', settings.s === 0 && !interrupted)
    }
  })
  followTime(n, m, line, v.zoom)

  plotField(n, m, (q) => points && (timeTarget(points, q) ?? 'wait'))
  n.addEventListener('pointermove', (e) => {
    if (e.buttons || !points) return
    const p = n.fieldAt({ x: e.clientX, y: e.clientY })
    if (n.dataset.handle !== p.key) n.dataset.handle = p.key
  })
  n.addEventListener('pointerleave', () => {
    if (!n.hasAttribute('data-active')) delete n.dataset.handle
  })

  drag(
    n,
    'Time · ' + (part?.name || m.name),
    (q) => {
      const key = timeTarget(points, q) ?? 'wait'
      n.dataset.handle = key
      return { key, original: events(m, s.scopeFor(m)), auto: key === 'length' && !val(m, key) }
    },
    (q, { key, original, auto }) => {
      const { dx, dy } = q.travel(key === 'd' ? undefined : 'x')
      // touching a note-controlled gate must not turn it into a fixed hold.
      const next = auto && !q.dx ? 0 : timeChange(original, key, dx * v.zoom)
      s.update(m, key, next)
      if (key === 'd') s.update(m, 's', original.s - dy / 0.0082)
      const factor = key === 'wait' ? 1 : original.factor
      viewRead((part?.name || m.name) + ' · ' + param(m, key).name, ms(val(m, key) * factor))
    },
    () => delete n.dataset.handle
  )
  return n
}
