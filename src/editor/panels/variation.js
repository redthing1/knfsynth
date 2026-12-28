import { variationCells, variationModes } from '../../knf/patch/catalog.js'
import { menu, number as readout } from '../fabric/controls.js'
import { cmd, div, gap, row, span } from '../fabric/elements.js'
import { valueMenu } from '../fabric/input.js'
import { onContext } from '../fabric/menu.js'
import { fmt, midi } from '../fabric/parameter.js'
import { editor, param } from '../workspace/context.js'
import { choice, number } from '../workspace/controls.js'
import { activePlot, live } from '../workspace/live.js'
import { columnAt, drawSteps } from './draw_steps.js'

const signed = (v) => (v > 0 ? '+' : '') + fmt(v) + '%'
const keyMode = Object.keys(variationModes).indexOf('key')

function shapes(m) {
  const keys = variationCells.slice(0, m.slots)
  const values = keys.map((key) => m[key])
  const fill = (name, value) =>
    cmd(name, () => {
      const s = editor.session
      s.begin(name + ' · ' + m.name, m)
      keys.forEach((key, i) => s.update(m, key, value(i)))
      s.finish()
    })
  return [
    fill('Centre', () => 0),
    fill('Alternate', (i) => (i % 2 ? 100 : -100)),
    fill('Spread', (i) => (200 * i) / (keys.length - 1) - 100),
    fill('Scatter', () => Math.round(200 * Math.random() - 100)),
    fill('Reverse', (i) => values.at(-i - 1)),
    fill('Rotate right', (i) => values.at(i - 1))
  ]
}

function column(m, field, i) {
  const label = span('offset-index')
  const value = span('offset-fill')
  const cell = div('offset-cell', value, field, label)
  onContext(cell, (_, point) => valueMenu(field, [], point))
  return live(cell, (n) => {
    n.hidden = i >= m.slots
    if (n.hidden) return
    const v = field.parameter.value
    label.textContent = m.order === keyMode && m.slots === 12 ? midi(60 + i).slice(0, -1) : i + 1
    n.title = field.parameter.name + ' · ' + signed(v)
    value.style.height = Math.abs(v) / 2 + '%'
    value.classList.toggle('below', v < 0)
  })
}

export function variation(m) {
  const by = choice(m, 'order', { group: true })
  const hints = {
    cycle: 'Next step on each attack · separate cycle per pad',
    held: 'Held keys keep their places · release one to free it',
    key: 'Repeat across the keyboard · choose 12 for one octave'
  }
  Object.keys(variationModes).forEach((key, i) => (by.children[i].title = hints[key]))
  const reading = span('offset-value')
  const tools = row(
    'offset-tools',
    by,
    number(m, 'slots', { arrows: true }),
    gap(),
    reading,
    menu('Shape offsets', () => shapes(m), 'Shape')
  )
  const fields = variationCells.map((key) => readout(param(m, key), { format: signed }))
  const cells = fields.map((field, i) => column(m, field, i))
  const lane = div('offset-lane', ...cells)
  let selected,
    latest,
    held = 0
  const show = () => {
    const at = selected ?? latest
    reading.textContent = at != null && at < m.slots ? signed(fields[at].parameter.value) : ''
  }
  live(lane, show)
  activePlot(lane, m, (info) => {
    const step = info?.steps?.[m.id]
    const mask = info?.heldSteps?.[m.id] || 0
    if (latest === step && held === mask) return
    latest = step
    held = mask
    cells.forEach((cell, i) => {
      cell.classList.toggle('sounding', !!(mask & (1 << i)))
      cell.classList.toggle('latest', step === i)
    })
    show()
  })
  lane.onpointermove = (e) => {
    const box = lane.getBoundingClientRect()
    selected = columnAt(Math.max(0, (e.clientX - box.left) / box.width), m.slots)
    show()
  }
  lane.onpointerleave = () => {
    selected = undefined
    show()
  }
  const level = (y) => Math.round(100 - 200 * y)
  drawSteps(
    lane,
    'Draw offsets',
    () => m.slots,
    fields,
    level,
    (changes) => {
      for (const [i, v] of changes) fields[i].parameter.set(v)
    }
  )
  return div('variation-editor', lane, tools)
}
