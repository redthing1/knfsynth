import { limits, defs } from '../../../knf/patch/catalog.js'
import { cmd, div, row, span } from '../../fabric/elements.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import { freq } from '../../fabric/parameter.js'
import { canvas } from '../../fabric/plot.js'
import { clamp } from '../../model/patch.js'
import { alignments, resonanceScale } from '../../model/resonator.js'
import { fromResonator } from '../../workspace/capture.js'
import { editor, param } from '../../workspace/context.js'
import { choice, drag, fader, plotField } from '../../workspace/controls.js'
import { tap } from '../../workspace/listening.js'
import { activePlot, live, refresh } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { measure } from './tuning.js'

function surface(m, side, key) {
  const tuning = span('body-frequency')
  const name = row('body-name', span('body-id', side), tuning, tap(m, 'body' + side))
  const tools = div('surface side-' + side, name, choice(m, key, { arrows: false }))
  return { tools, tuning }
}

function profile(plot, side, offset) {
  const line = plot.trace('resonances side-' + side)
  const ringing = plot.trace('ringing side-' + side)
  const dir = side === 'A' ? -1 : 1
  return (rows, power, position) => {
    let peaks = '',
      lit = ''
    for (const [i, mode] of rows.entries()) {
      const x = (position(mode.frequency) * 360).toFixed(2)
      const start = 'M' + x + ' ' + (50 + dir * 3) + 'v'
      const length = dir * 42 * Math.sqrt(mode.level)
      if (length) peaks += start + length.toFixed(2)
      const energy = power?.[offset + i]
      if (energy > 1e-8) lit += start + (dir * 42 * clamp(1 + Math.log10(energy) / 8)).toFixed(2)
    }
    line(peaks)
    ringing(lit)
  }
}

function tune(m, plot, model) {
  const interval = param(m, 'interval')
  function pick(x) {
    const { scale, rows, other } = model()
    const distance = (r) => Math.abs(scale.at(r.frequency, rows[0].frequency) - x)
    const nearest = (rings) =>
      rings.reduce((best, r, j) => (distance(r) < distance(rings[best]) ? j : best), 0)
    const i = nearest(other)
    return {
      i,
      a: nearest(rows),
      targets: alignments(rows, other[i], interval.value),
      span: scale.span
    }
  }
  const set = (v) => editor.session.update(m, 'interval', v)
  plotField(plot, m, () => 'interval')
  onContext(plot, (_, point) => {
    const box = plot.getBoundingClientRect()
    const { i, a, targets } = pick(point ? (point.x - box.left) / box.width : 0)
    const choices = targets.map((t) =>
      cmd('B' + (i + 1) + ' → A' + (t.i + 1) + ' · ' + freq(t.frequency), () => set(t.interval))
    )
    return openCommands(
      plot,
      'Tune body B',
      [...choices, cmd('Reset interval', () => set(0)), ...fromResonator(m, { a, b: i })],
      point
    )
  })
  const { min, max } = defs.body.interval
  drag(
    plot,
    'Tune ' + m.name + ' · Body B',
    ({ x, w }) => {
      const { i, targets, span } = pick(x)
      let value = interval.value
      return (point) => {
        const { stepX, fine } = point.travel('x')
        if (!stepX) return
        value = clamp(value + stepX * span, min, max)
        const snap = fine
          ? null
          : targets.find((t) => Math.abs(value - t.interval) < Math.min(0.28, (2 * span) / w))
        set(snap?.interval ?? value)
        const label = 'B' + (i + 1)
        if (snap) read(label + ' → A' + (snap.i + 1), freq(snap.frequency))
        else read(label, interval.format())
      }
    },
    (point, move) => move(point),
    () => refresh()
  )
}

function balance(m, key, label) {
  return row(
    'surface-balance',
    span('balance-caption', label),
    span('side-A', 'A'),
    fader(m, key, { horizontal: true }),
    span('side-B', 'B')
  )
}

export function bodyPair(m) {
  const a = surface(m, 'A', 'mode')
  const b = surface(m, 'B', 'partner')
  const plot = canvas('Drag to tune B · Right-click to match', 'body-pair')
  const first = profile(plot, 'A', 0)
  const second = profile(plot, 'B', limits.modes)
  let scale, base, active

  function paint(info) {
    const { rows, other } = info ? measure(m, info, true) : base
    const position = (hz) => scale.at(hz, rows[0].frequency)
    for (const [side, hz] of [
      [a, rows[0].frequency],
      [b, other[0].frequency]
    ]) {
      const label = freq(hz)
      if (side.tuning.textContent !== label) side.tuning.textContent = label
    }
    const power = info?.ringing?.[m.id]
    first(rows, power, position)
    second(other, power, position)
  }
  live(plot, () => {
    base = measure(m, null, true)
    if (!scale || !plot.hasAttribute('data-active')) scale = resonanceScale(base.rows, base.other)
    paint(active)
  })
  activePlot(plot, m, (info) => {
    active = info
    paint(info)
  })
  tune(m, plot, () => ({ ...base, scale }))
  return row(
    'module-content coupled',
    div(
      'display',
      row('tuned-bodies', div('surfaces', a.tools, b.tools), plot),
      row('surface-io', balance(m, 'aim', 'Hit'), balance(m, 'pickup', 'Hear'))
    )
  )
}
