import { math } from '../../host/wasm/module.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { editor, signal, param } from '../workspace/context.js'
import { drag, plotField } from '../workspace/controls.js'
import { showParam } from '../workspace/readout.js'
import { live, motion } from '../workspace/live.js'

function excursion(g) {
  const band = g.trace('shade')
  const heard = g.trace('played')
  const x = (value) => clamp(0.5 + value * 0.5)
  let left, right
  function show(range) {
    const a = range ? x(range.low) : 0
    const b = range ? x(range.high) : 0
    if (left === a && right === b) return
    left = a
    right = b
    band(a < b ? 'M' + a * 360 + ' 0H' + b * 360 + 'V100H' + a * 360 + 'Z' : '')
    heard.element.style.clipPath = 'inset(0 ' + (100 - b * 100) + '% 0 ' + a * 100 + '%)'
  }
  show(null)
  return { heard, show }
}

function adjust(m) {
  let control, position
  let previous = 0
  return ({ dx, dy, ev, w, h }) => {
    if (!control) {
      const x = Math.abs(w * dx)
      const y = Math.abs(h * dy)
      if (Math.max(x, y) < 2) return
      control = param(m, x > y ? 'drive' : 'mix')
      position = control.fraction()
    }
    const offset = control.key === 'drive' ? dx : -dy
    position = clamp(position + (offset - previous) * (ev.shiftKey ? 0.1 : 1))
    previous = offset
    editor.session.update(m, control.key, control.at(position))
    showParam(control)
  }
}

export function transfer(m) {
  const g = canvas('Input ↔ · Mix ↕', 'bipolar transfer')
  const dry = g.trace('gate-line')
  const line = g.trace()
  const played = excursion(g)
  const last = {}
  function draw(controls) {
    let changed = false
    for (const key of ['drive', 'mix', 'type', 'trim']) {
      const v = signal(m, key, controls)
      if (last[key] !== v) changed = true
      last[key] = v
    }
    if (!changed) return

    const samples = math.drive(last)
    let peak = 1
    for (const value of samples) peak = Math.max(peak, Math.abs(value))
    const scale = 0.45 / peak
    dry('M0 ' + (50 + 100 * scale) + 'L360 ' + (50 - 100 * scale))
    let path = ''
    for (let i = 0; i < samples.length; ++i) {
      path += plotPoint(i / (samples.length - 1), 0.5 - scale * samples[i])
    }
    line(path)
    played.heard(path)
  }
  live(g, () => draw())
  motion(g, (info) => {
    draw(info.controls)
    played.show(info.excursion?.[m.id])
  })

  plotField(g, m, () => 'drive')
  drag(
    g,
    'Drive and mix',
    () => adjust(m),
    (q, move) => move(q)
  )
  return g
}
