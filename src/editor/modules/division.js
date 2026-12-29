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
import { drag, dragAxis, number, pair, plotField } from '../workspace/controls.js'
import { activePlot, live, motion, plotChanges } from '../workspace/live.js'
import { showParam } from '../workspace/readout.js'
import { frequencyGrid } from './filter/curve.js'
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

// The two squared gains sum to one. The line separates the share of
// each frequency sent to Stripes (below) and Gaps (above).
export function stripeControl(stage) {
  const plot = canvas('Centre ↔ · Focus ↕', 'stripe-curve')
  const centre = param(stage, 'cut')
  const gaps = plot.trace('gaps')
  const passed = plot.trace('stripes')
  const line = plot.trace()
  const mark = plot.trace('centre')
  const paint = plotChanges(stage, stripes.controls, (model, rate) => {
    const grid = frequencyGrid(centre, phaserPoints(model, rate), rate, 174)
    const { curve } = math.phaserCurve(model, grid.hz, rate)
    let path = ''
    for (const [i, x] of grid.x.entries()) {
      const power = curve[2 * i] ** 2 + curve[2 * i + 1] ** 2
      path += plotPoint(x, 0.94 - 0.88 * power)
    }
    gaps(path + 'V0H0Z')
    passed(path + 'V100H0Z')
    line(path)
    mark(plotPoint(centre.fraction(model.cut), 0, true) + 'V100')
  })
  activePlot(plot, stage, (info) => {
    if (division(stage) === stripes) paint(info)
  })
  plotField(plot, stage, (q) => (q.y < 0.3 ? 'q' : 'cut'))
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  dragAxis(plot, stage, 'Stripes', 'cut', 'q', (key, control, q) => {
    if (key === 'cut') return
    const move = plotAxis(control, q.h, 96)
    return (p) => move(-p.dy, p.travel('y').fine)
  })
  const settings = div('parameters', pair(stage, 'spread'), pair(stage, 'q'))
  return live(row('stripe-control', plot, settings), (n) => {
    n.hidden = division(stage) !== stripes
    if (!n.hidden) paint()
  })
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
  const primary = splitInputs.map((d) => d.controls?.[0]).filter(Boolean)
  const controls = [...new Set(primary)].map((control) => {
    const node = control === 'every' ? cycleCount(stage) : number(stage, control)
    return live(span('split-setting', node), (n) => {
      n.hidden = division(stage).controls?.[0] !== control
    })
  })
  const count = row('count-setting', span('count-label', '×'), number(stage, 'notches'))
  return row(
    'division',
    select,
    controls,
    live(count, (n) => (n.hidden = division(stage) !== stripes))
  )
}

export function branchInput(lane, stage) {
  const names = () => {
    const { ports, id } = division(stage)
    if (!ports) return []
    const whole = defs.lane.input.options[0]
    if (id === 'cycles') return [whole, '1 in ' + val(stage, 'every'), 'Rest']
    return [whole, ...ports]
  }
  return splitChoice(
    lane,
    'input',
    names,
    (i) => editor.session.update(lane, 'input', i),
    (n, i) => {
      n.dataset.stripe = division(stage) === stripes ? i : ''
    }
  )
}
