import { stepCells, variationModes } from '../../knf/patch/catalog.js'
import { compareChoice } from '../fabric/choice_hold.js'
import { number as readout } from '../fabric/controls.js'
import { div, span } from '../fabric/elements.js'
import { entry, valueMenu } from '../fabric/input.js'
import { onContext } from '../fabric/menu.js'
import { fmt, midi, Parameter } from '../fabric/parameter.js'
import { listenFixed } from '../model/choices.js'
import { stepScale } from '../model/step_scale.js'
import { editor, get, param } from '../workspace/context.js'
import { activePlot, live, trackScan } from '../workspace/live.js'
import { inspectCandidates } from '../workspace/model_comparison.js'
import { read } from '../workspace/readout.js'
import { stepControls } from './step_controls.js'
import { columnAt, drawSteps } from './draw_steps.js'

const signed = (v) => (v > 0 ? '+' : '') + fmt(v) + '%'
const keyMode = Object.keys(variationModes).indexOf('key')

// hear one position on every key, through all the routes that share the row.
function comparePositions(m, preview) {
  const listen = (key) => {
    const active = stepCells.slice(0, m.slots)
    const values = Object.fromEntries(active.map((name) => [name, m[key]]))
    return listenFixed(editor.session, m, values)
  }
  return inspectCandidates(stepCells, listen, preview, '', compareChoice)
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
      const y = scale.read(m[stepCells[i]])
      limit = y < p.min ? '↓' : y > p.max ? '↑' : ''
      // A depth change can alter the reading without moving the step.
      if (p.value === p.clamp(y)) field.paint()
      else p.set(y, true)
    }
    const v = p.value - (scale?.zero ?? 0)
    const step = m.order === keyMode && m.slots === 12 ? midi(60 + i).slice(0, -1) : i + 1
    label.textContent = step + limit
    const brief = field.textContent.split(' ')[0]
    if (!limit && scale?.intervals && brief.length <= 3) label.dataset.brief = brief
    else delete label.dataset.brief
    cell.title = p.name + ' · ' + field.textContent
    if (scale) cell.title += ' · ' + m.name + ' alone' + (limit ? ' · at limit' : '')
    cell.title += ' · M to compare'
    value.style.height = (100 * Math.abs(v)) / (p.max - p.min) + '%'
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

export function stepRow(m, link, options = {}) {
  const target = link && param(get(link.to), link.key)
  let scale
  function describe(p) {
    read(p.name, scale.format(p.value, true), scale.beforeVia ? 'Pre-Via' : '')
  }
  function step(key) {
    const raw = param(m, key)
    if (!link) return readout(raw, m.kind === 'variation' ? { format: signed } : {})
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

  const { tools, shape, reading } = stepControls(m, options, () => scale)
  const fields = stepCells.map(step)
  const cells = fields.map((field, i) => column(m, field, i))
  const lane = div('offset-lane', ...cells)
  if (!link && m.kind === 'steps') lane.style.setProperty('--zero', '100%')
  lane.addEventListener('pointerdown', enterStep, true)
  if (link) lane.title = 'Draw steps · Shift for fine control · click a value to type'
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
    const at = patch ? stepCells.indexOf(key) : undefined
    if (at === compared) return
    compared = at
    if (at != null && scale && !scale.idle) describe(fields[at].parameter)
    show()
  })
  cells.forEach((cell, i) => inspect(cell, i))
  function highlight(step, mask) {
    if (latest === step && held === mask) return
    latest = step
    held = mask
    cells.forEach((cell, i) => {
      cell.classList.toggle('sounding', !!(mask & (1 << i)))
      cell.classList.toggle('latest', step === i)
    })
    show()
  }
  const cursor = span('step-position')
  const scan = trackScan(lane, m, (point, info) => {
    const x = point?.x
    cursor.hidden = x == null
    if (!cursor.hidden) cursor.style.left = 'clamp(2px, ' + x * 100 + '%, 100% - 2px)'
    const step = x == null ? undefined : columnAt(x, m.slots)
    highlight(info?.steps?.[m.id] ?? step, info?.heldSteps?.[m.id] || 0)
  })
  if (scan) lane.append(cursor)
  else activePlot(lane, m, (info) => highlight(info?.steps?.[m.id], info?.heldSteps?.[m.id] || 0))

  live(lane, () => {
    if (link) {
      scale = stepScale(editor.session, link)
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
    scan?.()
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
  const min = fields[0].parameter.min
  const level = (y) => Math.round(100 - (100 - min) * y)
  drawSteps(
    lane,
    m.kind === 'steps' ? 'Draw steps' : 'Draw offsets',
    () => m.slots,
    fields,
    level,
    (changes, fine) => {
      for (const [i, v] of changes) fields[i].parameter.set(scale && !fine ? scale.snap(v) : v)
    }
  )
  return div('step-editor', lane, idle, tools)
}
