import { defs, limits } from '../../knf/patch/catalog.js'
import { div, mark, short } from '../fabric/elements.js'
import { entry } from '../fabric/input.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { Parameter } from '../fabric/parameter.js'
import { repeat } from '../model/repeat.js'
import { columnAt } from '../model/stroke.js'
import { editor } from '../workspace/context.js'
import { live } from '../workspace/live.js'
import { drag } from '../workspace/controls.js'
import { cells, startHere } from './repeat_lanes.js'

const choices = [
  [undefined, 'Follow Keys'],
  ['all', 'Whole chord', 'All'],
  ['last', 'Last pressed', 'Last'],
  [1, 'Lowest', 'Low'],
  [-1, 'Highest', 'High'],
  [2, 'Second lowest', 'Lo 2'],
  [-2, 'Second highest', 'Hi 2']
]

function rankCommand(button, pick, side, set) {
  const from = side > 0 ? 'lowest' : 'highest'
  const rank = Number.isInteger(pick) && Math.sign(pick) === side ? Math.abs(pick) : 0
  const current = rank > 2
  return {
    name: 'From ' + from + '…',
    current,
    hint: current ? String(rank) : '',
    action() {
      const position = new Parameter({
        name: 'Count from ' + from,
        min: 1,
        max: limits.heldKeys,
        step: 1,
        initial: rank || 3
      })
      entry(button, position, (value) => set(value * side))
    }
  }
}

function pickCell(m, i) {
  const title = 'Held key · step ' + (i + 1)
  const order = () => defs.repeat.order.options[m.order]
  const set = (value) =>
    editor.session.reshape(m, (grid) => repeat.pick(grid, m.length, i, i, value))

  function menu(point) {
    const step = m.grid[i]
    const items = choices.map(([value, name]) => ({
      name,
      current: step.pick === value,
      hint: value === undefined ? order() : '',
      action: () => set(value)
    }))
    items.push(
      rankCommand(button, step.pick, 1, set),
      rankCommand(button, step.pick, -1, set),
      ...startHere(m, 'picks', i)
    )
    return openCommands(button, title, items, point)
  }

  const button = short(
    title,
    '',
    (e) => {
      if (e.detail) return
      if (e.shiftKey) set()
      else menu()
    },
    'flat'
  )
  button.setAttribute('aria-haspopup', 'menu')
  onContext(button, (_, point) => menu(point))
  return live(button, (n) => {
    const { action, pick } = m.grid[i]
    n.disabled = action !== 'hit'
    if (n.disabled) {
      if (n.textContent) n.textContent = ''
      return mark(n, action === 'tie' ? 'Keep previous key' : 'Rest')
    }
    const choice = choices.find(([value]) => value === pick)
    const direction = pick > 0 ? 'L' : 'H'
    const text = pick == null ? order() : choice?.[2] || direction + Math.abs(pick)
    const caption = text === 'Played' ? 'Play' : text
    if (n.textContent !== caption) n.textContent = caption
    n.classList.toggle('inherited', pick == null)
    const from = pick > 0 ? 'lowest' : 'highest'
    const label = choice?.[1] ?? Math.abs(pick) + ' from ' + from
    const hint = pick == null ? order() : 'Drag to copy · Shift to reset'
    mark(n, title + ' · ' + label + ' · ' + hint)
  })
}

// drag across a long pattern without opening a menu on each hit.
export function pickLane(m, count, width) {
  const lane = div('repeat-picks')
  cells(lane, count, width, (i) => pickCell(m, i))
  return drag(
    lane,
    'Choose held keys',
    ({ x, ev }) => {
      const index = columnAt(x, width)
      const step = m.grid[index % count]
      if (step.action !== 'hit') return false
      return { index, value: ev.shiftKey ? undefined : step.pick, reset: ev.shiftKey, moved: false }
    },
    ({ x }, stroke) => {
      const next = columnAt(x, width)
      if (next === stroke.index && !stroke.reset) return
      editor.session.reshape(m, (grid) =>
        repeat.pick(grid, count, stroke.index, next, stroke.value)
      )
      stroke.index = next
      stroke.moved = true
      stroke.reset = false
    },
    (cancel, stroke) => {
      if (!cancel && !stroke.moved) lane.children[stroke.index].click()
    }
  )
}
