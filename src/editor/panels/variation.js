import { variationCells, variationModes } from '../../knf/patch/catalog.js'
import { compareChoice } from '../fabric/choice_hold.js'
import { menu, number as readout } from '../fabric/controls.js'
import { cmd, div, row, short, span } from '../fabric/elements.js'
import { entry, valueMenu } from '../fabric/input.js'
import { onContext } from '../fabric/menu.js'
import { fmt, midi, Parameter } from '../fabric/parameter.js'
import { listenFixed } from '../model/choices.js'
import { variationScale } from '../model/variation.js'
import { editor, get, param } from '../workspace/context.js'
import { choice, number } from '../workspace/controls.js'
import { activePlot, live } from '../workspace/live.js'
import { inspectCandidates } from '../workspace/model_comparison.js'
import { read } from '../workspace/readout.js'
import { columnAt, drawSteps } from './draw_steps.js'

const signed = (v) => (v > 0 ? '+' : '') + fmt(v) + '%'
const keyMode = Object.keys(variationModes).indexOf('key')

function shapes(m, scale) {
  const keys = variationCells.slice(0, m.slots)
  const values = keys.map((key) => m[key])
  const offset = (v) => (scale ? scale.write(v) : v)
  const fill = (name, value) =>
    cmd(name, () => {
      const s = editor.session
      s.begin(name + ' · ' + m.name, m)
      keys.forEach((key, i) => s.update(m, key, value(i)))
      s.finish()
    })
  return [
    fill('Centre', () => offset(scale?.zero ?? 0)),
    fill('Alternate', (i) => offset(i % 2 ? 100 : -100)),
    fill('Spread', (i) => offset((200 * i) / (keys.length - 1) - 100)),
    fill('Scatter', () => offset(Math.round(200 * Math.random() - 100))),
    fill('Reverse', (i) => values.at(-i - 1)),
    fill('Rotate right', (i) => values.at(i - 1))
  ]
}

// hear one position on every key, through all the routes that share the row.
function comparePositions(m, preview) {
  const listen = (key) => {
    const active = variationCells.slice(0, m.slots)
    const values = Object.fromEntries(active.map((name) => [name, m[key]]))
    return listenFixed(editor.session, m, values)
  }
  return inspectCandidates(variationCells, listen, preview, '', compareChoice)
}

function column(m, field, i) {
  const label = span('offset-index')
  const value = span('offset-fill')
  const cell = div('offset-cell listen-across', value, field, label)
  onContext(cell, (_, point) => valueMenu(field, [], point))
  cell.paint = (scale) => {
    cell.hidden = i >= m.slots
    if (cell.hidden) return
    const p = field.parameter
    let limit = ''
    if (scale) {
      p.home = scale.zero
      p.detents = [scale.zero]
      const y = scale.read(m[variationCells[i]])
      limit = y < p.min ? '↓' : y > p.max ? '↑' : ''
      // A depth change can alter the reading without moving the step.
      if (p.value === p.clamp(y)) field.paint()
      else p.set(y, true)
    }
    const v = p.value - (scale?.zero ?? 0)
    const step = m.order === keyMode && m.slots === 12 ? midi(60 + i).slice(0, -1) : i + 1
    label.textContent = step + limit
    cell.title = p.name + ' · ' + field.textContent
    if (scale) cell.title += ' · ' + m.name + ' alone' + (limit ? ' · at limit' : '')
    cell.title += ' · M to compare'
    value.style.height = Math.abs(v) / 2 + '%'
    value.classList.toggle('below', v < 0)
  }
  return cell
}

// the index stays clickable when a long row has no room for numbers.
function enterStep(e) {
  const label = e.target.closest('.offset-index, .kf-number')
  if (!label || e.button || e.ctrlKey) return
  e.stopPropagation()
  e.preventDefault()
  entry(label.closest('.offset-cell').querySelector('.kf-number'))
}

export function variation(m, link, separate) {
  const target = link && param(get(link.to), link.key)
  let scale
  function describe(p) {
    read(p.name, scale.format(p.value, true), scale.beforeVia ? 'Pre-Via' : '')
  }
  function step(key) {
    const raw = param(m, key)
    if (!link) return readout(raw, { format: signed })
    const p = new Parameter({
      name: target.name + ' · ' + raw.name,
      min: -100,
      max: 100,
      format: (v) => scale?.format?.(v) ?? '',
      parse: (text) => scale.parse?.(text),
      change: (q) => {
        if (scale.idle) return
        raw.set(scale.write(q.value))
        describe(q)
      }
    })
    return readout(p)
  }

  const by = choice(m, 'order', { group: true })
  const hints = {
    cycle: 'Next step on each attack · separate cycle per pad',
    held: 'Held keys keep their places · release one to free it',
    key: 'Repeat across the keyboard · choose 12 for one octave',
    rotate: 'Next free voice · skip held positions'
  }
  Object.keys(variationModes).forEach((key, i) => (by.children[i].title = hints[key]))
  const reading = span('offset-value')
  const shape = menu('Shape offsets', () => shapes(m, scale), 'Shape')
  const tools = row(
    'offset-tools',
    by,
    number(m, 'slots', { arrows: true }),
    reading,
    separate && short(separate.name, 'Separate', separate.action),
    shape
  )
  const fields = variationCells.map(step)
  const cells = fields.map((field, i) => column(m, field, i))
  const lane = div('offset-lane', ...cells)
  lane.addEventListener('pointerdown', enterStep, true)
  const idle = link && span('offset-idle')
  let compared,
    selected,
    focused,
    latest,
    held = 0
  const show = () => {
    const at = compared ?? selected ?? focused ?? latest
    const field = !scale?.idle && at != null && at < m.slots && fields[at]
    reading.textContent = field ? field.textContent : scale?.beforeVia ? 'Pre-Via' : ''
  }
  const inspect = comparePositions(m, (key, patch) => {
    const at = patch ? variationCells.indexOf(key) : undefined
    if (at === compared) return
    compared = at
    if (at != null && scale && !scale.idle) describe(fields[at].parameter)
    show()
  })
  cells.forEach((cell, i) => inspect(cell, i))
  live(lane, () => {
    if (link) {
      scale = variationScale(editor.session, link)
      lane.hidden = shape.disabled = !!scale.idle
      idle.hidden = !lane.hidden
      idle.textContent = scale.idle ?? ''
      if (scale.idle) {
        reading.textContent = ''
        return
      }
      lane.style.setProperty('--zero', 50 - scale.zero / 2 + '%')
    }
    for (const cell of cells) cell.paint(scale)
    show()
  })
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
  lane.onfocusin = (e) => {
    focused = fields.indexOf(e.target)
    show()
  }
  lane.onfocusout = () => {
    focused = undefined
    show()
  }
  lane.onpointermove = (e) => {
    const box = lane.getBoundingClientRect()
    const i = columnAt(Math.max(0, (e.clientX - box.left) / box.width), m.slots)
    if (scale && !scale.idle && selected !== i) describe(fields[i].parameter)
    selected = i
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
  return div('variation-editor', lane, idle, tools)
}
