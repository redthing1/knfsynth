import { defs, splitInputs } from '../../knf/patch/catalog.js'
import { row, short, span } from '../fabric/elements.js'
import { openMenu } from '../fabric/menu.js'
import { canvas } from '../fabric/plot.js'
import { symbol } from '../fabric/symbols.js'
import { chain } from '../model/chain.js'
import { clamp } from '../model/patch.js'
import { editor, param, signal, val } from '../workspace/context.js'
import { drag, number, plotField } from '../workspace/controls.js'
import { live, motion } from '../workspace/live.js'
import { showParam } from '../workspace/readout.js'

function splitChoice(m, key, names, change) {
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
    const text = names()[val(m, key)]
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
    if (splitInputs[val(stage, 'type')].control === 'every') draw(info.controls)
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
  const controls = splitInputs.flatMap(({ control }) => {
    if (!control) return []
    const node = control === 'every' ? cycleCount(stage) : number(stage, control)
    return live(span('split-setting', node), (n) => {
      n.hidden = splitInputs[val(stage, 'type')].control !== control
    })
  })
  return row('division', select, controls)
}

export function branchInput(lane, stage) {
  const names = () => {
    const { ports, control } = splitInputs[val(stage, 'type')]
    if (!ports) return []
    const whole = defs.lane.input.options[0]
    if (control === 'every') return [whole, '1 in ' + val(stage, 'every'), 'Rest']
    return [whole, ...ports]
  }
  return splitChoice(lane, 'input', names, (i) => editor.session.update(lane, 'input', i))
}
