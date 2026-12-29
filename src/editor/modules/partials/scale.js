import { cmd, div, mark, span } from '../../fabric/elements.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import { fmt } from '../../fabric/parameter.js'
import { editor } from '../../workspace/context.js'
import { drag } from '../../workspace/controls.js'
import { live } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { barHeight, barTop } from '../drawing.js'
import { data, state, values } from './state.js'

const ticks = {
  Level: [-60, -48, -36, -24, -12],
  Phase: [-120, -60, 0, 60, 120],
  Tune: [-300, -75, 0, 75, 300],
  Ring: [5, 25, 100, 500, 2000, 8000]
}

// sample the drawn values once. later edits, frame changes and voices at
// different playheads must agree on which harmonics the group contains.
function select(m, field, cutoff, below) {
  const previous = data(m).group
  const group = previous.map((_, i) => {
    const value = field.get(m, i)
    if (field === values.Level && value === field.min) return 0
    return +(below ? value <= cutoff : value >= cutoff)
  })
  if (group.some((v, i) => previous[i] !== v)) editor.session.reshape(m, (x) => (x.group = group))
}

export function barScale(plot, m) {
  const ruler = mark(div('bank-scale'), 'Drag to group above · Shift for below')
  const unit = span('bank-unit')
  const grid = plot.trace('scale-grid')
  const shade = div('scale-range')
  plot.append(shade)
  shade.hidden = true
  let field

  live(ruler, () => {
    const mode = state(m).mode
    const next = values[mode] || values.Level
    if (field === next) return
    field = next
    unit.textContent = field.unit || 'ms'
    let path = ''
    ruler.replaceChildren(
      ...(ticks[mode] || ticks.Level).map((value) => {
        const tick = span('', fmt(value))
        const y = barTop(field.position(value))
        tick.style.top = y + '%'
        path += 'M0 ' + y + 'H360'
        return tick
      })
    )
    grid(path)
  })

  const label = (v) => (field.format ? field.format(v) : fmt(v) + ' ' + field.unit)
  function show(y, below, commit) {
    const h = barHeight(y)
    const cutoff = field.value(h)
    if (commit) select(m, field, cutoff, below)
    shade.style.setProperty('--edge', barTop(h) + '%')
    shade.classList.toggle('below', below)
    shade.hidden = false
    read('Group', (below ? '≤ ' : '≥ ') + label(cutoff))
  }
  const hide = () => {
    shade.hidden = true
    read()
  }
  ruler.onpointermove = (e) => {
    if (!e.buttons) show(e.offsetY / ruler.clientHeight, e.shiftKey, false)
  }
  ruler.onpointerleave = (event) => {
    if (!ruler.hasPointerCapture(event.pointerId)) hide()
  }
  drag(
    ruler,
    'Group partials',
    ({ ev }) => ({ below: ev.shiftKey }),
    ({ y }, { below }) => show(y, below, true),
    hide
  )
  onContext(ruler, (_, point) => {
    if (!point) return
    const { top, height } = ruler.getBoundingClientRect()
    const value = field.value(barHeight((point.y - top) / height))
    const item = (relation, below) =>
      cmd('Group ' + relation + ' ' + label(value), () => select(m, field, value, below))
    return openCommands(ruler, 'Group', [item('≥', false), item('≤', true)], point)
  })
  return [ruler, unit]
}
