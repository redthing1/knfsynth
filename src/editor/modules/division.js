import { defs, splitInputs } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { plotAxis } from '../fabric/adjustment.js'
import { div, row, short, span } from '../fabric/elements.js'
import { resetGesture } from '../fabric/input.js'
import { openMenu } from '../fabric/menu.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { symbol } from '../fabric/symbols.js'
import { chain } from '../model/chain.js'
import { clamp } from '../model/patch.js'
import { editor, param, signal, val } from '../workspace/context.js'
import { balance, drag, dragAxis, number, pair, plotField } from '../workspace/controls.js'
import { activePlot, live, motion, paintControls, plotChanges } from '../workspace/live.js'
import { showParam } from '../workspace/readout.js'
import { frequencyGrid } from './filter/curve.js'
import { harmonicControl } from './harmonic_split.js'
import { splitCurve } from './split_curve.js'
import { phaserPoints } from './phaser.js'

const division = (stage) => splitInputs[val(stage, 'type')]
const stripes = splitInputs.find((d) => d.id === 'stripes')

function splitChoice(m, key, names, change, mark) {
  const label = span('selection')
  const name = m.name + ' · ' + defs[m.kind][key].name
  const button = short(
    name,
    label,
    () => {
      const options = names().map((name) => ({ name }))
      openMenu(button, name, options, val(m, key), change)
    },
    'key split-choice'
  )
  button.append(symbol('down'))
  button.setAttribute('aria-haspopup', 'listbox')
  return live(button, (b) => {
    const choice = val(m, key)
    const text = names()[choice]
    mark?.(b, choice)
    b.hidden = !text
    if (text && label.textContent !== text) {
      label.textContent = text
      b.setAttribute('aria-label', name + ', ' + text)
    }
  })
}

// the drawing is a count. each wave stands for one return to the
// opening polarity, irrespective of its pitch or length in the audio.
function cycleCount(stage) {
  const plot = canvas('Choose which cycles to send · The first stays on Rest', 'cycle-count')
  const { min, max } = defs.parallel.every
  const waves = Array.from({ length: max }, (_, i) => {
    const x = 360 / max
    return 'M' + i * x + ' 50q' + x / 4 + ' -66 ' + x / 2 + ' 0t' + x / 2 + ' 0'
  })
  const picked = plot.trace('picked')
  const rest = plot.trace('other')
  let previous
  function draw(controls) {
    const n = Math.round(signal(stage, 'every', controls))
    if (n === previous) return
    previous = n
    let a = '',
      b = ''
    waves.forEach((wave, i) => {
      if ((i + 1) % n === 0) a += wave
      else b += wave
    })
    picked(a)
    rest(b)
  }
  live(plot, () => draw())
  motion(plot, (info) => {
    if (division(stage).id === 'cycles') draw(info.controls)
  })
  plotField(plot, stage, () => 'every')
  const control = param(stage, 'every')
  drag(
    plot,
    'Select cycles',
    () => ({ owner: stage }),
    ({ x }) => {
      control.set(clamp(Math.floor(x * max) + 1, min, max))
      showParam(control)
    }
  )
  return row('count-setting', plot, span('count-label', 'Every'), number(stage, 'every'))
}

function stripeControl(stage) {
  const plot = canvas('Centre ↔ · Focus ↕ · M to listen', 'stripe-curve')
  const centre = param(stage, 'cut')
  const chart = splitCurve(plot, stage)
  const mark = plot.trace('centre')
  const paint = plotChanges(stage, stripes.controls, (model, rate) => {
    const grid = frequencyGrid(centre, phaserPoints(model, rate), rate, 174)
    const { curve } = math.phaserCurve(model, grid.hz, rate)
    chart.draw(grid.x, curve)
    mark(plotPoint(centre.fraction(model.cut), 0, true) + 'V100')
  })
  activePlot(plot, stage, paint)
  live(plot, () => {
    chart.highlight()
    paint()
  })
  plotField(plot, stage, (q) => (q.y < 0.3 ? 'q' : 'cut'))
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  dragAxis(plot, stage, 'Stripes', 'cut', 'q', (key, control, q) => {
    if (key === 'cut') return
    const move = plotAxis(control, q.h, 96)
    return (p) => move(-p.dy, p.travel('y').fine)
  })
  const settings = div('parameters', pair(stage, 'spread'), pair(stage, 'q'))
  return [plot, settings]
}

const quick = { every: cycleCount, balance }
const graphs = { stripes: stripeControl, harmonics: harmonicControl }

function divisionArea(stage, name, build) {
  let shown
  return live(row(name), (area) => {
    const current = division(stage)
    if (current === shown) return
    shown = current
    const items = build(current) ?? []
    area.hidden = !items.length
    area.replaceChildren(...items)
    paintControls(area)
  })
}

export function divisionPlot(stage) {
  return divisionArea(stage, 'split-control', ({ id }) => graphs[id]?.(stage))
}

export function divider(stage) {
  const s = editor.session
  const select = splitChoice(
    stage,
    'type',
    () => defs.parallel.type.options,
    (type) => {
      if (type !== val(stage, 'type'))
        s.edit('Divide ' + stage.name, (p) => chain.divide(p, stage, type, s.scopeFor(stage)))
    }
  )
  const controls = divisionArea(stage, 'split-setting', (mode) => {
    const key = mode.controls?.[0]
    if (!key) return
    const make = quick[key] ?? number
    const items = [make(stage, key)]
    if (mode === stripes)
      items.push(row('count-setting', span('count-label', '×'), number(stage, 'notches')))
    return items
  })
  return row('division', select, controls)
}

export function branchInput(lane, stage) {
  const button = splitChoice(
    lane,
    'input',
    () => editor.session.branchInputs(stage),
    (i) => editor.session.update(lane, 'input', i),
    (n, i) => {
      const { id } = division(stage)
      n.dataset.side = graphs[id] || id === 'balance' ? i : ''
    }
  )
  button.dataset.listen = lane.id
  button.dataset.band = 'input'
  return button
}
