import { meshLines } from '../../../knf/patch/catalog.js'
import { compareChoice } from '../../fabric/choice_hold.js'
import { row, span } from '../../fabric/elements.js'
import { freq } from '../../fabric/parameter.js'
import { plotPoint } from '../../fabric/plot.js'
import { listenFixed, listenSettings } from '../../model/choices.js'
import { audition } from '../../workspace/audition.js'
import { editor } from '../../workspace/context.js'
import { say } from '../../workspace/messages.js'
import { inspectCandidates } from '../../workspace/model_comparison.js'
import { gainAt, responseHeight, responseShape } from './curve.js'

const all = { name: 'All' }
const options = [all, ...meshLines]

export function meshTrial(s, m, line) {
  const trial = line.pickup ? listenFixed(s, m, { [line.pickup]: 0 }) : listenSettings(s, m, {})
  // A soloed pickup is upstream of its level. Listen through the mix.
  if (trial.monitor === m.id) {
    trial.band = ''
    trial.index = 0
  }
  return trial
}

export function meshCompare(m, show) {
  const s = editor.session
  let playing
  const prepare = (line) => {
    const candidate = meshTrial(s, m, line)
    playing = line
    return candidate
  }
  const inspect = inspectCandidates(options, prepare, (line) => show(line), {
    original: () => all,
    bind: compareChoice,
    sustain: !s.kit
  })
  const buttons = options.map((line, i) => {
    const label = line.pickup ? 'Hear without pickup ' + line.name : 'Hear the full mix'
    const trial = audition(
      () => prepare(line),
      (error) => say(error.message),
      label,
      {
        style: 'key',
        text: line.pickup ? '−' + line.name : 'All'
      }
    )
    trial.draw = (info) => show(info ? playing : undefined)
    inspect(trial.button, i, { trial, tool: trial.button })
    return trial.button
  })
  return row('mesh-compare', buttons)
}

// Rank by absolute change in amplitude. A deep null far below the
// other modes can have a huge dB ratio and almost no audible effect.
export function pickupChange(grid, full, without) {
  let difference = 0,
    strongest
  for (let i = 0; i < grid.hz.length; i++) {
    const a = gainAt(full, i)
    const b = gainAt(without, i)
    const delta = Math.abs(b - a)
    if (delta <= difference) continue
    difference = delta
    strongest = { x: grid.x[i], hz: grid.hz[i], a, b }
  }
  return strongest
}

export function pickupDifference(plot) {
  const alternative = plot.trace('mesh-alternative')
  const mark = plot.trace('mesh-change')
  const reading = span('plot-reading mesh-reading')
  plot.append(reading)
  return (grid, curve, line, other) => {
    reading.hidden = !other
    if (!other) {
      alternative('')
      mark('')
      return
    }
    alternative(responseShape(plot, grid, other).line)
    const change = pickupChange(grid, curve, other)
    const name = 'Without ' + line.name
    if (!change) {
      mark('')
      reading.textContent = name + ' · No change'
      return
    }
    const { x, hz, a, b } = change
    const to = responseHeight(b)
    mark(plotPoint(x, 1, true) + plotPoint(x, to, false) + 'm-3 0h6')
    const db = 20 * Math.log10(b / a)
    reading.classList.toggle('left', x > 0.6)
    const amount = Number.isFinite(db) ? Math.abs(db).toFixed(1) : '∞'
    const sign = db > 0 ? '+' : '−'
    reading.textContent = name + ' · ' + freq(hz) + ' · ' + sign + amount + ' dB'
  }
}
