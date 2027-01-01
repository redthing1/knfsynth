import { $, div, row, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { chain } from '../model/chain.js'
import { moveChoice } from '../model/choices.js'
import { listening } from './audition.js'
import { editor, strokeLabel } from './context.js'
import { compareItems } from './model_comparison.js'
import { moduleItem } from './module_items.js'
import { entries, showPicker } from './module_picker.js'
import { open } from './navigation.js'
import { highlightGap } from './path/gaps.js'
import {
  gapControls,
  neighbour,
  neighbours,
  outputName,
  pathNames,
  signalLine,
  splitInput,
  stepControls
} from './path/preview.js'

function moveEnds({ node, path, order }) {
  const s = editor.session
  if (!path.newLane) return neighbours(path, s.owners.get(path.owner?.id), { order, node })
  const source = s.branchInputs(path.owner)[path.input] || splitInput(s.p, path.owner, node)
  return [source, outputName(path.owner)]
}

export function moveLabel(choice) {
  const { node, path } = choice
  const s = editor.session
  const from = s.owners.get(node.id)
  const to = s.owners.get(path.owner?.id)
  const stroke = from?.pad && s.local && !to ? ' · ' + strokeLabel(s) : ''
  let title = pathNames(path).at(-1)
  if (path.source) title = path.source.name + ' · Mod FX'
  if (path.newLane) title = '+ ' + path.newLane + ' · ' + chain.branchLevel + '%'
  const slot = span('fx-slot', node.name)
  const left = path.empty && span('move-empty', path.empty.lane.name + ' ' + path.empty.state)
  return row(
    'move-label',
    span('fx-owner', title + stroke),
    signalLine(moveEnds(choice), slot),
    left
  )
}

// each destination remembers its own gap while comparing positions.
function movePosition(item, mark) {
  const { node, path, order, current } = item.choice
  const s = editor.session
  const ports = path.newLane && s.branchInputs(path.owner)
  const key = $('.menu-item', item.tool.parentElement)
  const names = pathNames(path)
  const shown = path.newLane ? names.slice(-2) : names
  const title = row(
    'move-path',
    shown.flatMap((name, i) => [i > 0 && span('connector', '›'), neighbour(name)])
  )
  const share = path.newLane && chain.branchLevel + '%'
  if (share) title.append(span('move-share', share))
  const { empty } = path
  const steps = row('move-steps')
  const slot = span('fx-slot', node.name)
  item.tool.before(steps)

  function show(index) {
    if (path.newLane) {
      path.input = index
      buttons = stepControls(
        index,
        0,
        ports.length - 1,
        change,
        (delta) => 'Input · ' + (ports[index + delta] || ports[index])
      )
    } else {
      path.index = index
      buttons = gapControls(order, index, change)
    }
    const ends = moveEnds(item.choice)
    const line = signalLine(ends, slot)
    if (current()) line.append(symbol('check'))
    key.setAttribute('aria-current', current())
    key.replaceChildren(title, line)
    const label = [
      [ends[0], node.name, ends[1]].join(' › '),
      share,
      empty && empty.lane.name + ' ' + empty.state
    ]
      .filter(Boolean)
      .join(' · ')
    key.title = item.name + ' · ' + label + ' · Hold or M to compare'
    key.setAttribute('aria-description', label)
    if (buttons) {
      const { earlier, later } = buttons
      earlier.tabIndex = later.tabIndex = -1
      steps.replaceChildren(earlier, later)
    }
    if (empty) steps.prepend(row('move-empty', neighbour(empty.lane.name), span('', empty.state)))
  }

  function change(index) {
    show(index)
    key.focus({ preventScroll: true })
    mark(item)
    item.trial.refresh()
  }

  let buttons
  key.onkeydown = (e) => {
    if (e.key === ' ') return item.trial.hold(e)
    const step = e.key === 'ArrowLeft' ? buttons?.earlier : e.key === 'ArrowRight' && buttons?.later
    if (!step) return
    e.preventDefault()
    e.stopPropagation()
    step.click()
  }
  show(path.newLane ? path.input : (path.index ?? order.length))
}

export function chooseMove(anchor, node, paths) {
  const name = 'Move ' + node.name
  const list = div('move-picker')
  const loop = listening()
  const items = paths.map((path) => {
    const choice = moveChoice(editor.session, node, path)
    const item = moduleItem(pathNames(path).join(' › '), choice, (m) => m && open(m.id))
    return { ...item, choice }
  })
  let clear, selected
  function mark(item) {
    clear?.()
    selected?.classList.remove('move-target')
    selected = item.tool.parentElement
    selected.classList.add('move-target')
    clear = highlightGap(editor.session.p, item.choice.gap)
  }
  function visit(item) {
    if (loop.playing?.held() && loop.playing !== item.trial) item.trial.play()
    mark(item)
  }
  const focus = items.findIndex((item) => item.choice.current())
  entries(list, name, compareItems(items, loop, mark), { focus, visit })
  for (const item of items) movePosition(item, mark)
  const popup = showPicker(anchor, name, null, list)
  popup.addEventListener('close', () => clear?.(), { once: true })
}
