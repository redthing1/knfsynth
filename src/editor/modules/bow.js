import { math } from '../../host/wasm/module.js'
import { div, span } from '../fabric/elements.js'
import { canvas } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { param, part, signal, soundingPitch, val } from '../workspace/context.js'
import { drag, dragAxis, plotField } from '../workspace/controls.js'
import { liveSize, plotChanges, activePlot } from '../workspace/live.js'
import { read } from '../workspace/readout.js'

const x = (speed) => 0.5 + speed / 200
const y = (pressure) => 1 - pressure / 100

// each ray is one pressure/speed ratio. mirror it for a reverse stroke.
function field(curve, aspect) {
  const right = [],
    left = []
  curve.forEach((value, i) => {
    const u = i / (curve.length - 1)
    const angle = (Math.atan2(u, aspect * (1 - u)) * 180) / Math.PI
    const alpha = clamp(value / 0.32)
    const colour = 'rgba(0,0,0,' + alpha.toFixed(3) + ') '
    left.push(colour + angle.toFixed(2) + 'deg')
    right.push(colour + (180 - angle).toFixed(2) + 'deg')
  })
  return 'conic-gradient(from -90deg at 50% 100%,' + left.concat(right.reverse()).join(',') + ')'
}

function axes(g, m) {
  const base = g.handle('Speed', 'bow-mark along')
  const side = g.handle('Pressure', 'bow-mark across')
  const handle = g.handle('Stroke')
  const cross = g.trace('bow-cross')
  return () => {
    const a = x(val(m, 'speed')),
      b = y(val(m, 'force'))
    handle(a, b)
    base(a, 1)
    side(0, b)
    cross('M0 ' + b * 100 + 'H360M' + a * 360 + ' 0V100')
  }
}

function play(g, m) {
  const speed = param(m, 'speed')
  const force = param(m, 'force')
  const from = (p) => {
    const a = x(val(m, 'speed')),
      b = y(val(m, 'force'))
    const dx = (p.x - a) * p.w,
      dy = (p.y - b) * p.h
    const near = Math.hypot(dx, dy) <= 8
    const left = p.x * p.w,
      bottom = (1 - p.y) * p.h
    const axis = near || Math.min(left, bottom) > 9 ? '' : left < bottom ? 'force' : 'speed'
    return { a, b, axis, near, closest: axis || (Math.abs(dx) < Math.abs(dy) ? 'speed' : 'force') }
  }
  plotField(g, m, (p) => from(p).closest)
  g.addEventListener('pointermove', (event) => {
    if (g.hasPointerCapture(event.pointerId)) return
    const { left, top, width: w, height: h } = g.getBoundingClientRect()
    const { axis } = from({ x: (event.clientX - left) / w, y: (event.clientY - top) / h, w, h })
    if (g.dataset.axis !== axis) g.dataset.axis = axis
  })
  drag(
    g,
    'Bow stroke',
    (p) => {
      const { a, b, near, axis } = from(p)
      const relative = near || p.ev.shiftKey
      return { axis, x: relative ? a : p.x, y: relative ? b : p.y }
    },
    (p, start) => {
      const { dx, dy, fine } = p.travel()
      const motion = start.x + dx - 0.5
      if (start.axis !== 'force') speed.set(!fine && Math.abs(motion) * p.w < 3 ? 0 : 200 * motion)
      if (start.axis !== 'speed') force.set(100 * (1 - start.y - dy))
      read('Speed ' + speed.format(), 'Pressure ' + force.format())
    }
  )
}

export function bow(m) {
  const g = canvas('Speed ↔ · Pressure ↕ · Light marks where the note catches', 'bow-map')
  const map = span('bow-field')
  const grip = span('bow-grip')
  grip.title = 'Average grip over the last vibration'
  g.prepend(map)
  const speed = span('bow-speed', 'Speed ↔')
  const force = span('bow-force', 'Pressure ↕')
  for (const [label, key] of [
    [speed, 'speed'],
    [force, 'force']
  ]) {
    plotField(label, m, () => key)
    dragAxis(label, m, param(m, key).name, key, key)
  }
  g.trace('base-line')('M180 0V100')
  const position = axes(g, m)
  const heard = g.handle(null, 'sounding')
  let aspect, curve
  const project = () => {
    if (curve && aspect) map.style.maskImage = field(curve, aspect)
  }
  const refresh = plotChanges(
    m,
    ['pitch', 'ratio', 'cents', 'offsetHz', 'decay', 'damp', 'position'],
    (model, rate, key) => {
      curve = math.bowMap(model, key, rate)
      project()
    }
  )
  let current
  function motion(info) {
    current = info
    const held = info?.cursor?.[m.id]
    const percent = held === undefined ? '' : Math.round(held * 100) + '%'
    const caption = percent ? 'Grip ' + percent : ''
    if (grip.textContent !== caption) grip.textContent = caption
    const speed = signal(m, 'speed', info?.controls)
    const pressure = signal(m, 'force', info?.controls)
    const moving = speed !== val(m, 'speed') || pressure !== val(m, 'force')
    heard(moving ? x(speed) : -1, y(pressure))
    refresh(undefined, Math.round(soundingPitch(part(m.id), info)))
  }
  liveSize(g, ({ width, height }) => {
    const next = width / (2 * height)
    if (next !== aspect) {
      aspect = next
      project()
    }
    position()
    motion(current)
  })
  activePlot(g, m, motion)
  play(g, m)
  return [g, div('bow-axes', force, speed, grip)]
}
