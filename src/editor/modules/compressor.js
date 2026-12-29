import { math } from '../../host/wasm/module.js'
import { defs, motionOutputs } from '../../knf/patch/catalog.js'
import { plotAxis } from '../fabric/adjustment.js'
import { div, row, short, span } from '../fabric/elements.js'
import { resetGesture } from '../fabric/input.js'
import { canvas, plotPoint, fill } from '../fabric/plot.js'
import { clamp, motionSource } from '../model/patch.js'
import { param, signal } from '../workspace/context.js'
import { drag, listenInput, pair, plotField, source } from '../workspace/controls.js'
import { tap } from '../workspace/listening.js'
import { live, motion } from '../workspace/live.js'
import { showParam } from '../workspace/readout.js'

const low = defs.compressor.threshold.min - 6
const high = 12
const position = (db) => 0.06 + 0.88 * clamp((db - low) / (high - low))

function transfer(m) {
  const g = canvas('Threshold ↔ · Ratio ↕', 'compression-curve')
  g.trace('base-line')('M0 100L360 0')
  const guide = g.trace('gate-line')
  const line = g.trace()
  const bend = g.handle('Threshold')
  const slope = g.handle('Ratio', 'node delay')
  const level = g.handle('', 'node detector-level')
  const values = {}
  let corner
  function draw(controls) {
    const threshold = signal(m, 'threshold', controls)
    const ratio = signal(m, 'ratio', controls)
    if (threshold === values.threshold && ratio === values.ratio) return
    values.threshold = threshold
    values.ratio = ratio
    const curve = math.compression(values, low, high)
    let d = ''
    for (const [i, output] of curve.entries()) {
      const x = low + ((high - low) * i) / (curve.length - 1)
      d += plotPoint(position(x), 1 - position(output), !i)
    }
    line(d)
    corner = position(threshold)
    const at = Math.round(((threshold - low) / (high - low)) * (curve.length - 1))
    bend(corner, 1 - position(curve[at]))
    slope(position(high), 1 - position(curve.at(-1)))
    guide(plotPoint(corner, 1, true) + 'V' + (1 - position(curve[at])) * 100)
  }
  level(-1, 0)
  live(g, () => draw())
  motion(g, (info) => {
    draw(info.controls)
    const sample = info.compression?.[m.id]
    if (!sample?.detector) return level(-1, 0)
    const input = 10 * Math.log10(sample.detector)
    level(input < low ? -1 : position(input), 1 - position(input - sample.reduction))
  })
  const field = ({ x }) => x > (corner + position(high)) / 2 ? 'ratio' : 'threshold'
  plotField(g, m, field)
  resetGesture(g, (e) => g.fieldAt({ x: e.clientX, y: e.clientY }))
  return drag(
    g,
    'Shape compression',
    (q) => {
      const key = field(q)
      const control = param(m, key)
      const vertical = key === 'ratio'
      const size = vertical ? q.h : q.w
      const travel = vertical ? Math.max(96, size) : size * (position(control.max) - position(control.min))
      const move = plotAxis(control, size, travel)
      return (point) => {
        const { fine } = point.travel(vertical ? 'y' : 'x')
        move(vertical ? point.dy : point.dx, fine)
        showParam(control)
      }
    },
    (q, move) => move(q)
  )
}

function history(m, match) {
  const g = canvas('Detector and gain reduction', 'compression-history')
  const output = source(motionSource(m), 'source', motionOutputs[m.kind].name)
  const reading = span('reduction-db', '0 dB')
  output.append(reading)
  const key = g.trace('detector-fill')
  const area = g.trace('shade')
  const reduction = g.trace()
  const seconds = 2
  const recent = []
  let trim
  match.disabled = true
  match.onclick = () => param(m, 'trim').set(trim)
  motion(g, (info) => {
    const now = info.seconds
    if (recent.at(-1)?.time === now) return
    if (recent.at(-1)?.time > now) recent.length = 0
    while (recent.length && recent[0].time < now - seconds) recent.shift()
    const sample = info.compression?.[m.id]
    if (sample) recent.push({ ...sample, time: now })

    const start = recent.length ? 1 - (now - recent[0].time) / seconds : 1
    let envelope = 'M0 100' + plotPoint(start, 1, false)
    let line = 'M0 5' + plotPoint(start, 0.05, false)
    let dry = 0
    let wet = 0
    for (const p of recent) {
      const x = 1 - (now - p.time) / seconds
      envelope += plotPoint(x, 1 - 0.68 * clamp(Math.sqrt(p.detector)), false)
      line += plotPoint(x, 0.05 + 0.9 * clamp(p.reduction / 18), false)
      dry += p.dryEnergy
      wet += p.wetEnergy
    }
    key(fill(envelope))
    reduction(line)
    area(line + 'V0H0Z')
    const db = sample?.reduction || 0
    const text = (db < 0.05 ? '0' : '−' + db.toFixed(1)) + ' dB'
    if (text !== reading.textContent) reading.textContent = text

    // Match the wet signal once. Leave an ordinary Trim edit in the patch.
    if (sample?.dryEnergy > 1e-7 && wet > 1e-7) {
      trim = Math.round(100 * Math.log10(dry / wet)) / 10
      match.disabled = false
    }
  })
  return div('reduction-meter', g, output)
}

export function compressor(m) {
  const match = short('Set Trim to match input level', 'Match', null, 'flat')
  const plots = row('compression-plots', transfer(m), history(m, match))
  const input = row(
    'compression-input',
    span('key-label', 'Listen to'),
    listenInput(m),
    tap(m, 'detector'),
    pair(m, 'cut'),
    match
  )
  return row('module-content', div('display', plots, input))
}
