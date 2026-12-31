import { menu, number } from '../fabric/controls.js'
import { cmd, div, marker, pressed, short, span } from '../fabric/elements.js'
import { entry } from '../fabric/input.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { fmt } from '../fabric/parameter.js'
import { symbol } from '../fabric/symbols.js'
import { repeat } from '../model/repeat.js'
import { color, editor, tint } from '../workspace/context.js'
import { live } from '../workspace/live.js'
import { editRepeat } from '../workspace/navigation.js'
import { drawSteps } from './draw_steps.js'
import { cells } from './repeat_lanes.js'
import { holdLabel, holdParameter } from './strike_values.js'

const follow = (source) => (source.kind === 'macro' ? source.value * 0.01 : 0)

function write(rule, i, id, value) {
  const { session } = editor
  if (session.byId.get(rule.id) !== rule || rule.grid[i].holds?.[id] === value) return
  session.reshape(rule, (grid) => repeat.hold(grid[i], id, value))
}

// Notes and Played refer to the same attack. Accents have their own clock.
function hitValues(rule, targets) {
  const held = (i) => targets.filter(({ source }) => rule.grid[i].holds?.[source.id] != null)
  const hit = (i) => rule.grid[i].action === 'hit'

  function enter(button, i, source) {
    const field = holdParameter(source, i, follow(source), rule.grid[i].holds?.[source.id])
    entry(button, field, (v) => {
      write(rule, i, source.id, v / field.max)
      editRepeat(rule, source)
    })
  }

  function drop(element, i) {
    element.dataset.sourceDrop = ''
    element.sourceDrop = (m) => {
      const target = targets.find((t) => t.source.id === m.id)
      if (!target || (i != null && !(target.active && hit(i)))) return
      const { source } = target
      return {
        element,
        label: source.name + ' → ' + (i == null ? rule.name : 'Step ' + (i + 1)),
        commit: () => (i == null ? editRepeat(rule, source) : enter(element, i, source))
      }
    }
    return element
  }

  function commands(button, i) {
    const items = held(i)
    if (!items.length) return []
    const values = items.map(({ source, active }) => {
      const amount = holdLabel(source, rule.grid[i].holds[source.id])
      if (!active || !hit(i))
        return { ...cmd('Free ' + source.name, () => write(rule, i, source.id)), hint: amount }
      return { ...cmd(source.name + '…', () => enter(button, i, source)), hint: amount }
    })
    values[0].separate = true
    if (items.length > 1 || (hit(i) && items[0].active))
      values.push(
        cmd(items.length > 1 ? 'Free step values' : 'Free ' + items[0].source.name, () =>
          editor.session.reshape(rule, (grid) => {
            delete grid[i].holds
          })
        )
      )
    return values
  }

  function marks(button, i) {
    const strip = span('repeat-marks')
    let shown = []
    button.append(strip)
    return () => {
      const items = held(i)
      if (items.length !== shown.length || items.some((item, j) => item !== shown[j])) {
        shown = items
        strip.replaceChildren(...items.map(({ source }) => tint(span(''), source)))
      }
      return items.map(
        ({ source }) => source.name + ' ' + holdLabel(source, rule.grid[i].holds[source.id])
      )
    }
  }
  return { drop, commands, marks }
}

function holdLane(rule, { source, active }, count, width) {
  const { session } = editor
  const { id, name } = source
  const macro = source.kind === 'macro'
  const lane = tint(div('repeat-holds'), source)
  lane.classList.toggle('bipolar', !macro)
  const controls = []
  const at = (i) => rule.grid[i].holds?.[id]
  const enabled = (i) => active && rule.grid[i].action === 'hit'
  const free = () => follow(source)
  const set = (i, value) => write(rule, i, id, value)

  cells(lane, count, width, (i) => {
    const control = holdParameter(source, i, free(), at(i), (v) => {
      session.touch('Set ' + name)
      set(i, v)
    })
    const field = number(control, { format: (v) => fmt(v, macro ? 1 : 2) })
    const column = div('accent-bar', span('accent-fill'), field)
    controls.push(field)
    field.addEventListener('keydown', (e) => {
      if (e.key !== 'Backspace' && e.key !== 'Delete') return
      e.preventDefault()
      e.stopPropagation()
      set(i)
    })
    return live(column, (n) => {
      const value = at(i)
      field.inert = !enabled(i)
      control.home = control.max * free()
      if (!control.editing) control.set(control.max * (value ?? free()), true)
      n.classList.toggle('held', value != null)
      n.classList.toggle('silent', field.inert)
      n.style.setProperty('--level', control.fraction())
      n.classList.toggle('negative', value < 0)
      if (value != null) n.title = control.name + ' · Double-click to free'
      else n.title = field.inert ? '' : 'Follow ' + name + ' · Drag to hold'
    })
  })

  onContext(lane, (target, point) => {
    const column = target.closest('[data-cell]')
    if (!column) return
    const i = Number(column.dataset.cell)
    const field = column.querySelector('.kf-number')
    const control = field.parameter
    const items = []
    if (enabled(i))
      items.push(cmd('Enter value…', () => entry(field, control, (v) => set(i, v / control.max))))
    if (at(i) != null) items.push(cmd('Free ' + name, () => set(i)))
    else if (macro && enabled(i)) items.push(cmd('Hold ' + name, () => set(i, free())))
    if (items.length) return openCommands(column, control.name, items, point)
  })

  const sample = controls[0].parameter
  const level = (y) => sample.at(1 - y)
  return drawSteps(
    lane,
    'Draw ' + name,
    () => width,
    controls,
    level,
    (changes) => {
      const paint = new Map()
      for (const [index, v] of changes) {
        const i = index % count
        if (enabled(i)) paint.set(i, v === undefined ? undefined : v / sample.max)
      }
      if (!paint.size || [...paint].every(([i, value]) => at(i) === value)) return
      session.reshape(rule, (grid) => {
        for (const [i, value] of paint) repeat.hold(grid[i], id, value)
      })
    },
    { erase: true }
  )
}

export function repeatHolds(rule) {
  const { session, view } = editor
  const targets = repeat.holdTargets(session.p, rule)
  if (!targets.length) return {}
  const hits = hitValues(rule, targets)
  const choice = view.repeatValues?.[rule.id]
  const selected =
    targets.find((t) => t.source.id === choice?.id) || targets.find((t) => t.saved) || targets[0]
  const visible = choice?.visible ?? selected.saved
  const { source } = selected
  const { drop } = hits
  const toggle = short('Hold a control on individual hits', 'Values', () =>
    editRepeat(rule, source, !visible)
  )
  const count = (id) => {
    let hits = 0
    for (let i = 0; i < rule.length; i++) if (rule.grid[i].holds?.[id] != null) hits++
    return hits
  }
  live(toggle, (b) => {
    const rows = targets.filter(({ source }) => count(source.id))
    const hidden = rows.some((t) => !visible || t !== selected)
    const text = hidden ? 'Values ' + rows.length : 'Values'
    if (b.textContent !== text) b.textContent = text
  })
  pressed(toggle, visible)
  drop(toggle)

  const list = () => {
    const items = targets.map(({ source: m, active }) => {
      const hits = count(m.id)
      return {
        ...cmd(m.name, () => editRepeat(rule, m)),
        current: visible && m === source,
        hint: !active ? 'Inactive' : hits ? hits + ' held' : ''
      }
    })
    if (visible && count(source.id))
      items.push({
        ...cmd('Clear row', () =>
          session.reshape(rule, (grid) => {
            for (const step of grid.slice(0, rule.length)) repeat.hold(step, source.id)
          })
        ),
        separate: true
      })
    return items
  }
  const picker = (button) =>
    onContext(button, (_, point) => openCommands(button, 'Step values', list(), point))
  picker(toggle)
  if (!visible) return { hits, toggle }

  const label = drop(menu('Step values', list, span('', source.name), 'flat repeat-control'))
  picker(label)
  label.prepend(marker(color(source)))
  label.append(symbol('down'))
  return { hits, toggle, label, lane: (n, w) => drop(holdLane(rule, selected, n, w)) }
}
