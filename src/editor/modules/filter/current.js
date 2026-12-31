import { math } from '../../../host/wasm/module.js'
import { compareChoice } from '../../fabric/choice_hold.js'
import { canvas } from '../../fabric/plot.js'
import { listenFixed, listenSettings } from '../../model/choices.js'
import { editor } from '../../workspace/context.js'
import { dragAxis } from '../../workspace/controls.js'
import { live, motion, plotChanges } from '../../workspace/live.js'
import { inspectCandidates } from '../../workspace/model_comparison.js'
import { transferCurve } from '../transfer.js'
import { holdPeak } from './stages.js'

export function cellCurrent(m) {
  const g = canvas('Cell current · Bias ↔ · Cells ↕', 'bipolar transfer cell-current')
  const plot = transferCurve(g, 'base-line')
  const span = 2.5
  const hold = holdPeak()
  let cells = m
  const draw = plotChanges(m, ['cells', 'bias'], (model) => {
    cells = model
    // both calls share the waveform buffer. keep the centred trace for comparison.
    const neutral = model.bias ? math.transistorCurve({ ...model, bias: 0 }, span).slice() : null
    plot.draw(span, math.transistorCurve(model, span), neutral)
  })
  live(g, () => draw())
  motion(g, (info) => {
    draw(info)
    const loss = info.cells?.[m.id]
    const volts = loss > 0 ? math.transistorPeak(cells, loss) : 0
    const peak = hold(info, Math.min(volts / span, 1))
    plot.show(peak ? { low: -peak, high: peak } : null, 1)
  })
  dragAxis(g, m, 'Cell current', 'bias', 'cells')

  const s = editor.session
  const hear = (key) =>
    key === 'saved' ? listenSettings(s, m, {}) : listenFixed(s, m, { bias: 0 })
  const compare = inspectCandidates(['centre'], hear, undefined, {
    original: () => 'saved',
    bind: compareChoice,
    action: 'centre Bias',
    sustain: !s.kit,
    live: true
  })
  compare(g, 0)
  return g
}
