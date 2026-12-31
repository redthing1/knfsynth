import { defs, harmonicSelections, splitInputs } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { cmd, div, el, mark, pressed } from '../fabric/elements.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { freq } from '../fabric/parameter.js'
import { canvas } from '../fabric/plot.js'
import { editor, param, part, soundingPitch, val } from '../workspace/context.js'
import { drag, pair } from '../workspace/controls.js'
import { activePlot, live, plotChanges } from '../workspace/live.js'
import { read } from '../workspace/readout.js'
import { splitCurve } from './split_curve.js'

const all = defs.parallel.teeth.max
const count = Math.log2(all + 1)
const controls = splitInputs.find((d) => d.id === 'harmonics').controls
const index = (x) => Math.min(count - 1, Math.floor(x * count))

// Sample each summit and its shoulders even when a band is narrower
// than one column in either the local plot or the response of the chain.
export function harmonicPoints(model, tuning, rate) {
  const points = []
  for (let i = 0; i < count; ++i) {
    const hz = (i + 1) * tuning.cutoff
    if (hz >= rate / 2) break
    if (!(model.teeth & (1 << i))) continue
    points.push({ cutoff: hz })
    for (const d of [0.125, 0.25, 0.5, 1, 2]) {
      const width = tuning.width * d
      if (hz > width) points.push({ cutoff: hz - width })
      if (hz + width < rate / 2) points.push({ cutoff: hz + width })
    }
  }
  return points
}

function harmonicGrid(model, tuning, rate) {
  const start = tuning.cutoff / 2
  const span = tuning.cutoff * count
  const last = Math.min(start + span, rate / 2)
  if (last <= start) return { x: [], hz: [] }
  const hz = harmonicPoints(model, tuning, rate)
    .map((point) => point.cutoff)
    .filter((f) => f > start && f < last)
  for (let i = 0; i <= count * 12; i++) hz.push(start + ((last - start) * i) / (count * 12))
  hz.sort((a, b) => a - b)
  return { x: hz.map((f) => (f - start) / span), hz }
}

function assignments(plot, stage) {
  const mask = param(stage, 'teeth')
  const keys = Array.from({ length: count }, (_, i) => {
    const key = el('button', '', i + 1)
    key.type = 'button'
    key.tabIndex = i ? -1 : 0
    key.addEventListener('click', (e) => {
      if (!e.detail) mask.set(mask.value ^ (1 << i))
    })
    return key
  })
  const strip = div('harmonic-keys', keys)
  strip.addEventListener('keydown', (e) => {
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (!direction) return
    e.preventDefault()
    e.stopPropagation()
    const i = keys.indexOf(e.target)
    const next = keys[(i + count + direction) % count]
    e.target.tabIndex = -1
    next.tabIndex = 0
    next.focus()
  })
  plot.append(strip)
  plot.style.setProperty('--teeth', count)
  drag(
    plot,
    'Pick harmonics',
    ({ x }) => ({ owner: stage, last: index(x), add: !(mask.value & (1 << index(x))) }),
    ({ x }, stroke) => {
      const i = index(x)
      const low = Math.min(stroke.last, i)
      const high = Math.max(stroke.last, i)
      const span = 2 ** (high + 1) - 2 ** low
      stroke.last = i
      mask.set(stroke.add ? mask.value | span : mask.value & ~span)
      read('Harmonic ' + (i + 1), stroke.add ? 'Harmonics' : 'Rest')
    }
  )
  const set = (title, bits) => cmd(title, () => mask.set(bits))
  onContext(plot, (_, point) =>
    openCommands(
      plot,
      'Harmonics',
      [
        ...Object.entries(harmonicSelections).map(([name, bits]) => set(name, bits)),
        set('Invert', all ^ mask.value)
      ],
      point
    )
  )
  return keys
}

export function harmonicControl(stage) {
  const owner = part(stage.id)
  const plot = canvas('Paint harmonics · M to listen', 'stripe-curve harmonic-curve')
  const keys = assignments(plot, stage)
  const chart = splitCurve(plot, stage, (x) => (val(stage, 'teeth') & (1 << index(x)) ? 0 : 1))
  const paint = plotChanges(stage, ['type', ...controls], (model, rate, pitch) => {
    const tuning = math.filterPitches(model, pitch, rate)
    const grid = harmonicGrid(model, tuning, rate)
    chart.draw(grid.x, math.filterCurve(model, grid.hz, pitch, rate))
    keys.forEach((key, i) => {
      const hz = (i + 1) * tuning.cutoff
      key.classList.toggle('beyond', hz >= rate / 2)
      pressed(key, model.teeth & (1 << i))
      mark(key, 'Harmonic ' + (i + 1) + ' · ' + freq(hz))
    })
  })
  activePlot(plot, stage, (info) => paint(info, soundingPitch(owner, info)))
  live(plot, () => {
    chart.highlight()
    const info = editor.audio?.info
    paint(null, soundingPitch(owner, info?.count && !info.preview ? info : null))
  })
  const settings = div('parameters', pair(stage, 'q'), owner && pair(stage, 'key'))
  return [plot, settings]
}
