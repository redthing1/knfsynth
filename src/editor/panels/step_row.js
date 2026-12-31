import { stepCells, triggerPort, variationModes } from '../../knf/patch/catalog.js'
import { compareChoice } from '../fabric/choice_hold.js'
import { number as readout } from '../fabric/controls.js'
import { cmd, div, span } from '../fabric/elements.js'
import { entry, valueMenu } from '../fabric/input.js'
import { onContext } from '../fabric/menu.js'
import { fmt, midi } from '../fabric/parameter.js'
import { listenPosition } from '../model/choices.js'
import { followedContacts } from '../model/hit_pattern.js'
import { stepParameter, stepScale } from '../model/step_scale.js'
import { columnAt } from '../model/stroke.js'
import { editMarks, markName } from '../modules/contact/steps.js'
import { hitInput } from '../modules/hit_input.js'
import { triggerFields } from '../modules/trigger.js'
import { audition } from '../workspace/audition.js'
import { contactSelection, editor, param } from '../workspace/context.js'
import { activePlot, live, trackScan } from '../workspace/live.js'
import { say } from '../workspace/messages.js'
import { inspectCandidates } from '../workspace/model_comparison.js'
import { read } from '../workspace/readout.js'
import { chooseStep, stepControls } from './step_controls.js'
import { incomingHits } from './step_hits.js'
import { drawSteps } from './draw_steps.js'

const signed = (v) => (v > 0 ? '+' : '') + fmt(v) + '%'
const keyMode = Object.keys(variationModes).indexOf('key')

function column(m, field, i) {
  const label = span('offset-index')
  const value = span('offset-fill')
  const cell = div('offset-cell listen-across', value, field, label)
  cell.paint = (scale, map, current) => {
    cell.hidden = i >= m.slots
    if (cell.hidden) return
    const p = field.parameter
    let limit = ''
    if (scale) {
      p.stops = scale.stops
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
    const marks = map?.steps[i]
    if (marks?.length) cell.dataset.contact = markName(map.hand, marks)
    else delete cell.dataset.contact
    cell.toggleAttribute('data-selected', !!marks?.includes(current))
    cell.title = (cell.dataset.contact || p.name) + ' · ' + field.textContent
    if (limit) cell.title += ' · at limit'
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
  // Touch browsers can expand the number's hit target into the graph.
  if (e.pointerType === 'touch' && e.clientY < e.currentTarget.getBoundingClientRect().bottom)
    return
  e.stopPropagation()
  e.preventDefault()
  entry(label.closest('.offset-cell').querySelector('.kf-number'))
}

export function stepRow(m, link, options = {}) {
  let scale, map
  function describe(p) {
    read(p.name, scale.format(p.value, true), scale.beforeVia ? 'Pre-Via' : '')
  }
  function step(key) {
    const p = link ? stepParameter(editor.session, link, key, () => scale, describe) : param(m, key)
    return readout(p, {
      pointer: false,
      format: !link && m.kind === 'variation' ? signed : undefined
    })
  }

  const { tools, shape, reading } = stepControls(m, options, () => scale)
  const fields = stepCells.map(step)
  const cells = fields.map((field, i) => column(m, field, i))
  const lane = div('offset-lane', ...cells)
  const hear = (key) => listenPosition(editor.session, m, key)
  if (!link && m.kind === 'steps') lane.style.setProperty('--zero', '100%')
  lane.addEventListener('pointerdown', enterStep, true)
  onContext(lane, (target, point) => {
    const i = cells.indexOf(target.closest('.offset-cell'))
    if (i < 0) return
    const play = () =>
      audition(
        () => hear(stepCells[i]),
        (error) => say(error.message)
      ).play()
    const actions = [cmd('Hear step', play)]
    const pick = chooseStep(m, stepCells[i], scale, point)
    if (pick) actions.push(pick)
    if (map?.steps[i]?.length) actions.push(editMarks(map.hand, map.steps[i]))
    return valueMenu(fields[i], actions, point)
  })
  if (link) lane.title = 'Draw steps · Shift for fine control · click a value to type'
  const idle = link && span('offset-idle')
  let compared,
    selected,
    focused,
    latest,
    held = 0
  let hits
  const show = () => {
    const hovered = compared ?? selected ?? focused
    hits?.point(hovered)
    const at = hovered ?? latest
    const field = !scale?.idle && at != null && at < m.slots && fields[at]
    reading.textContent = field ? field.textContent : scale?.beforeVia ? 'Pre-Via' : ''
  }
  const preview = (key, patch) => {
    const at = patch ? stepCells.indexOf(key) : undefined
    if (at === compared) return
    compared = at
    if (at != null && scale && !scale.idle) describe(fields[at].parameter)
    show()
  }
  const inspect = inspectCandidates(stepCells, hear, preview, { bind: compareChoice })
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
    map = followedContacts(editor.session, m)
    const current = map && contactSelection(map.hand).i
    for (const cell of cells) cell.paint(scale, map, current)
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
    const i = columnAt((e.clientX - box.left) / box.width, m.slots)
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
  const snap = (v, fine) => (scale && !fine ? scale.draw(v) : v)
  drawSteps(
    lane,
    m.kind === 'steps' ? 'Draw steps' : 'Draw offsets',
    () => m.slots,
    fields,
    level,
    (changes, fine) => {
      for (const [i, v] of changes) fields[i].parameter.set(snap(v, fine))
    }
  )
  const clocked = m.kind === 'steps'
  const edge = clocked && live(triggerFields(m), (n) => (n.hidden = !triggerPort(m)))
  if (options.large && clocked) hits = incomingHits(m, fields, cells, hear, snap)
  return div('step-editor', lane, idle, hits, clocked && hitInput(m), edge, tools)
}
