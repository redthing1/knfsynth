import { effectTaps } from '../../knf/patch/catalog.js'
import { plotAxis } from '../fabric/adjustment.js'
import { div, row, span } from '../fabric/elements.js'
import { resetGesture } from '../fabric/input.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { param, signal } from '../workspace/context.js'
import { drag, number, plotField } from '../workspace/controls.js'
import { tap } from '../workspace/listening.js'
import { live, motion } from '../workspace/live.js'
import { showParam } from '../workspace/readout.js'
import { levelMatch } from './dynamics.js'

const bands = effectTaps.lift.slice(1)
const cuts = ['bass', 'treble']
const travel = 0.25
const range = 30
const y = (db) => clamp(0.5 - db / range)

function graph(m, match) {
  const g = canvas('Split ↔ · Balance ↕', 'lift-plot')
  g.trace('base-line')('M0 50H360')
  const raise = g.trace('raise')
  const cut = g.trace('cut')
  const dividers = g.trace('dividers')
  const splits = cuts.map((key) => param(m, key))
  const handles = splits.map((p) => g.handle(p.name, 'node divider'))
  const balance = bands.map((key) => g.handle(param(m, key).name, 'node balance'))
  const edges = [0, 0, 0, 1]
  function draw(controls, sample) {
    let lines = ''
    for (const [i, key] of cuts.entries()) {
      const x = 0.17 + 0.41 * i + travel * splits[i].fraction(signal(m, key, controls))
      edges[i + 1] = x
      handles[i](x, 0.5)
      lines += plotPoint(x, 0, true) + 'V100'
    }
    dividers(lines)
    let up = ''
    let down = ''
    for (const [i, key] of bands.entries()) {
      const a = edges[i]
      const b = edges[i + 1]
      balance[i]((a + b) / 2, y(signal(m, key, controls)))
      const db = sample?.gain[i] ?? 0
      const area = plotPoint(a, y(db), true) + plotPoint(b, y(db), false) + 'V50H' + a * 360 + 'Z'
      if (db > 0.01) up += area
      if (db < -0.01) down += area
    }
    raise(up)
    cut(down)
  }
  live(g, () => draw())
  motion(g, (info) => {
    const sample = info.lift?.[m.id]
    draw(info.controls, sample)
    match.update(info.seconds, sample, signal(m, 'mix', info.controls) * 0.01)
  })
  function field({ x, w }) {
    for (const [i, key] of cuts.entries())
      if (Math.abs(x - edges[i + 1]) * w < 14) return key
    return bands.find((_, i) => x <= edges[i + 1])
  }
  plotField(g, m, field)
  resetGesture(g, (e) => g.fieldAt({ x: e.clientX, y: e.clientY }))
  return drag(
    g,
    'Shape bands',
    (q) => {
      const key = field(q)
      const control = param(m, key)
      const split = cuts.includes(key)
      const move = split
        ? plotAxis(control, q.w, travel * q.w)
        : plotAxis(control, q.h, Math.max(72, (q.h * (control.max - control.min)) / range))
      return (point) => {
        const { fine } = point.travel(split ? 'x' : 'y')
        move(split ? point.dx : -point.dy, fine)
        showParam(control)
      }
    },
    (q, move) => move(q)
  )
}

export function lift(m) {
  const match = levelMatch(m)
  const levels = bands.map((key) => {
    const solo = tap(m, key)
    solo.append(span('', param(m, key).name))
    return row('band-level', solo, number(m, key))
  })
  const splits = row('band-splits', number(m, 'bass'), match.button, number(m, 'treble'))
  return row('module-content', div('display', row('band-levels', levels), graph(m, match), splits))
}
