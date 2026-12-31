import { limits, defs, repeatOrder } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { menu, number as controlNumber } from '../fabric/controls.js'
import {
  div,
  span,
  row,
  head,
  panel,
  marker,
  mark,
  gap,
  pressed,
  $,
  short,
  icon,
  cmd
} from '../fabric/elements.js'
import { valueMenu } from '../fabric/input.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { fmt } from '../fabric/parameter.js'
import { symbol } from '../fabric/symbols.js'
import { drawingButton } from '../library/browser.js'
import { separate } from '../model/movements.js'
import { repeat } from '../model/repeat.js'
import { columnAt } from '../model/stroke.js'
import { addMod, modActions, repeatChoices } from '../workspace/actions.js'
import { get, tint, color, editor } from '../workspace/context.js'
import { power, choice, number, drag } from '../workspace/controls.js'
import { live, motion } from '../workspace/live.js'
import { listenOnHold, soloAction } from '../workspace/listening.js'
import { listenLabel } from '../workspace/listen_path.js'
import { drawSteps } from './draw_steps.js'
import { pickLane } from './repeat_keys.js'
import { cells, laneLabel, startHere } from './repeat_lanes.js'
import { played, arrivals } from './repeat_output.js'
import { open as viewOpen, openPart } from '../workspace/navigation.js'
import { repeatMidi } from './repeat_midi.js'
import { repeatHolds } from './repeat_holds.js'

const rules = () => editor.session.p.mods.filter((m) => m.kind === 'repeat')
const partsFor = (m) => repeat.parts(editor.session.p, m)
const open = (m) => viewOpen(m.id)

function ruleButton(b) {
  const m = get(b.rule)
  const badge = short(
    'Edit ' + m.name + ' on ' + b.name,
    span('', m.name),
    () => open(m),
    'flat repeat-link'
  )
  badge.prepend(marker(color(m)))
  return live(badge, (n) => n.classList.toggle('is-off', !m.on))
}

function repeatPreview(m) {
  const chart = short('Edit ' + m.name + ' steps', '', () => open(m), 'flat repeat-preview')
  const bars = Array.from({ length: limits.repeatSteps }, () => span(''))
  chart.append(...bars)
  live(chart, () => {
    const edges = math.repeatEdges(m)
    bars.forEach((bar, i) => {
      bar.hidden = i >= m.length
      if (bar.hidden) return
      const gate = repeat.gate(m, i)
      bar.style.flexGrow = edges[i + 1] - edges[i]
      bar.dataset.mode = gate
      bar.style.setProperty('--level', m.grid[i % repeat.accents(m)].accent / 127)
      bar.style.setProperty('--gate', gate === 'hold' ? '100%' : m.grid[i].gate + '%')
    })
  })
  motion(chart, (info) =>
    bars.forEach((n, i) => n.classList.toggle('current', info.steps[m.id] === i))
  )
  return div(
    'repeat-mini',
    chart,
    row(
      'extras',
      choice(m, 'division', { arrows: false }),
      short('Edit ' + m.name, 'Edit steps', () => open(m))
    )
  )
}

function independent(m, part) {
  const { session: s, view: v } = editor
  const phases = {}
  const select = (copy) => {
    v.rule = copy.id
    v.scroll[copy.id] = v.scroll[m.id] || 0
  }
  const split = (p) => {
    const copy = separate(p, m)
    repeat.assign(part, copy)
    phases[copy.id] = m.id
    return copy
  }
  s.edit('Separate ' + part.name + ' from ' + m.name, split, { phases, select })
}

function repeatTarget(m, part, count = partsFor(m).length) {
  const s = editor.session
  const assigned = get(part.rule)
  const selected = assigned === m
  const name = selected
    ? 'Play directly'
    : assigned
      ? 'Move from ' + assigned.name + ' to ' + m.name
      : 'Play with ' + m.name
  const toggle = cmd(name, () => s.edit(name, () => repeat.assign(part, selected ? null : m)))
  const menu = () => {
    const items = [toggle]
    if (assigned && !selected) items.unshift(cmd('Edit ' + assigned.name, () => open(assigned)))
    if (selected && count > 1 && s.p.mods.length < limits.modulators) {
      items.unshift({
        ...cmd('Make independent', () => independent(m, part)),
        hint: part.name,
        help: 'Copy the steps for ' + part.name + (m.channel ? ' · MIDI stays on ' + m.name : '')
      })
    }
    items.push(soloAction(part))
    return items
  }
  return { assigned, selected, toggle, menu }
}

function partTargets(m) {
  const { session: s, view: v } = editor
  const area = div('repeat-targets')
  const members = partsFor(m)
  const targets = s.kit ? [...s.group, ...members.filter((b) => b.pad !== s.pad)] : s.p.parts
  for (const part of targets) {
    const { assigned, selected, toggle, menu } = repeatTarget(m, part, members.length)
    const pad = s.kit && part.pad !== s.pad && get(part.pad).name
    const label = pad && pad !== part.name ? pad + ' · ' + part.name : part.name
    const b = short(label + ' · ' + (assigned?.name || 'Direct'), span('', label), toggle.action)
    if (selected && members.length > 1) b.title += ' · Shared by ' + members.length + ' parts'
    b.title += ' · ' + toggle.name + ' · Hold to hear'
    listenOnHold(listenLabel(b, part))
    b.listenAt = () => ({ accept: () => openPart(part) })
    b.dataset.assign = part.id
    if (assigned) b.prepend(marker(color(assigned)))
    onContext(b, (_, point) => openCommands(b, label, menu(), point))
    area.append(pressed(b, selected))
  }
  area.onscroll = () => {
    v.targetScroll = area.scrollLeft
  }
  return area
}

function header(m, targets, keep, toggle) {
  const picker = menu(
    'Choose a repeat',
    () => repeatChoices(rules(), open, m),
    span('', m.name),
    'flat repeat-name'
  )
  picker.prepend(marker(color(m)))
  picker.append(symbol('down'))
  return head(
    'repeat-toolbar',
    row(
      'repeat-id',
      power(m),
      picker,
      gap(),
      drawingButton(m),
      icon('New repeat', 'plus', () => addMod('repeat')),
      menu(m.name + ' actions', () => modActions(m), '', 'plain')
    ),
    targets,
    toggle,
    ...repeatMidi(m, keep)
  )
}

function settings(m) {
  const field = (k, name) =>
    row(
      'repeat-field',
      span('', name || defs.repeat[k].name),
      defs.repeat[k].options ? choice(m, k, { arrows: false }) : number(m, k)
    )
  const advance = live(field('advance', 'Per key'), (n) => {
    n.inert = m.order === repeatOrder.chord || m.order === repeatOrder.last
  })
  const start = field('clock')
  start.title = 'Start on press, on beat or in sync'
  return div(
    'repeat-setup',
    start,
    field('division'),
    field('swing'),
    field('order'),
    advance,
    field('velocity')
  )
}

function actionLane(m, count, width, hits) {
  const lane = div('repeat-actions')
  const next = (i, tie) =>
    m.grid[i].action === (tie ? 'tie' : 'rest') ? 'hit' : tie ? 'tie' : 'rest'
  const set = (i, action) =>
    editor.session.reshape(m, (grid) => {
      grid[i].action = action
    })
  cells(lane, count, width, (i) => {
    const b = short('Step ' + (i + 1), String(i + 1), (e) => {
      if (!e.detail) set(i, next(i, e.shiftKey))
    })
    hits?.drop(b, i)
    const values = hits?.marks(b, i)
    onContext(b, (_, point) => {
      const actions = ['hit', 'rest', 'tie']
      const choices = ['Hit', 'Rest', 'Tie to previous'].map((name, j) => ({
        ...cmd(name, () => set(i, actions[j])),
        current: m.grid[i].action === actions[j]
      }))
      if (hits) choices.push(...hits.commands(b, i))
      return openCommands(b, 'Step ' + (i + 1), [...choices, ...startHere(m, 'notes', i)], point)
    })
    return live(b, (n) => {
      const state = m.grid[i].action
      n.dataset.action = state
      pressed(n, state !== 'rest')
      const held = values?.() || []
      mark(n, ['Step ' + (i + 1), state, ...held, 'Shift to tie'].join(' · '))
    })
  })
  const slot = (x) => columnAt(x, width)
  return drag(
    lane,
    'Paint steps',
    ({ x, ev }) => ({ index: slot(x), mode: next(slot(x) % count, ev.shiftKey) }),
    ({ x }, stroke) => {
      const at = slot(x)
      if (stroke.index === at && m.grid[at % count].action === stroke.mode) return
      editor.session.reshape(m, (grid) => {
        for (let i = Math.min(at, stroke.index); i <= Math.max(at, stroke.index); i++)
          grid[i % count].action = stroke.mode
      })
      stroke.index = at
    }
  )
}

function values(m, count, width, key) {
  const lane = div('repeat-values repeat-' + key)
  const gate = key === 'gate'
  const shift = key === 'offset'
  const format = (v) => {
    if (gate) return v + '%'
    if (shift && !v) return ''
    return (v > 0 ? '+' : '') + fmt(v) + (shift ? '%' : '')
  }
  const controls = Array.from({ length: count }, (_, i) => repeat.cell(editor.session, m, i, key))
  cells(lane, count, width, (i) => {
    const control = controls[i]
    const value = controlNumber(control, { format, horizontal: gate || shift })
    if (shift) onContext(value, (_, point) => valueMenu(value, startHere(m, 'shifts', i), point))
    const field = div('repeat-value', value)
    return live(field, (n) => {
      const step = m.grid[i]
      control.set(step[key] ?? control.home, true)
      if (shift) {
        // moving a rest or tie also changes where the preceding note ends.
        n.style.setProperty('--shift', 100 * control.fraction() + '%')
        n.classList.toggle('shifted', !!step.offset)
        n.title = 'Drag left for earlier, right for later'
        return
      }
      const state = gate ? repeat.gate(m, i) : step.action === 'hit' ? 'edit' : 'silent'
      n.dataset.mode = state
      value.inert = state !== 'edit'
      if (gate) n.style.setProperty('--gate', step.gate + '%')
      if (state === 'hold') n.title = 'Held through the next step'
      else if (state === 'silent')
        n.title = step.action === 'rest' ? 'Rest' : gate ? 'No note to tie' : 'Keep previous pitch'
      else n.title = gate ? 'Drag the gate end' : control.name
    })
  })
  return lane
}

function accentLane(m, count, width) {
  const lane = div('repeat-accents')
  const params = Array.from({ length: count }, (_, i) =>
    repeat.cell(editor.session, m, i, 'accent')
  )
  const controls = []
  cells(lane, count, width, (i) => {
    const param = params[i]
    const number = controlNumber(param)
    controls.push(number)
    const column = div('accent-bar', span('accent-fill'), number)
    onContext(column, (_, point) => valueMenu(number, startHere(m, 'accents', i), point))
    return live(column, (n) => {
      const value = m.grid[i].accent
      param.set(value, true)
      n.title = 'Accent ' + (i + 1) + ' · ' + value
      n.style.setProperty('--level', value / 127)
    })
  })
  const level = (y) => Math.max(1, Math.round((1 - y) * 127))
  drawSteps(
    lane,
    'Draw accents',
    () => width,
    controls,
    level,
    (changes) => {
      if (changes.every(([i, v]) => m.grid[i % count].accent === v)) return
      editor.session.reshape(m, (grid) => {
        for (const [i, value] of changes) grid[i % count].accent = value
      })
    }
  )
  return { lane, params }
}

function tracks(m, result, holds) {
  const columns = div('repeat-tracks')
  let rows = [],
    notes,
    levels
  const rebuild = () => {
    const a = repeat.accents(m)
    if (notes === m.length && levels === a) return
    notes = m.length
    levels = a
    const width = Math.max(notes, levels)
    const accents = accentLane(m, levels, width)
    result.fill(notes, width, accents)
    rows = [
      actionLane(m, notes, width, holds.hits),
      pickLane(m, notes, width),
      values(m, notes, width, 'pitch'),
      values(m, notes, width, 'offset'),
      values(m, notes, width, 'gate'),
      accents.lane,
      ...(holds.lane ? [holds.lane(notes, width)] : []),
      result.notes
    ]
    columns.style.setProperty('--cells', width)
    columns.replaceChildren(...rows, arrivals(m))
    for (const n of columns.querySelectorAll('[data-reactive]')) n.reactive()
  }
  rebuild()
  return motion(live(columns, rebuild), (info) => {
    for (const n of rows) {
      const idx = (n.classList.contains('repeat-accents') ? info.accents : info.steps)[m.id]
      if (n.index === idx) continue
      n.children[n.index]?.classList.remove('current')
      n.children[idx]?.classList.add('current')
      n.index = idx
    }
  })
}

function labels(m, output, held) {
  const length = number(m, 'length')
  const cycle = number(m, 'accentLength', { format: (v) => v || '=' })
  cycle.title = '= matches Notes length and rotation'
  return div(
    'repeat-labels',
    row('', laneLabel(m, 'notes'), length),
    laneLabel(m, 'picks'),
    span('', 'Pitch'),
    laneLabel(m, 'shifts'),
    span('', 'Gate'),
    row('', laneLabel(m, 'accents'), cycle),
    held,
    output
  )
}

function repeatEditor() {
  const { session: s, view: v } = editor
  const selected = get(v.rule)
  const m = selected?.kind === 'repeat' ? selected : get(s.recentPart?.rule) || rules()[0]
  v.rule = m.id
  const targets = partTargets(m)
  const holds = repeatHolds(m)
  const result = played(m, targets, holds.hits)
  const scroll = div(
    'repeat-scroll',
    labels(m, result.label, holds.label),
    tracks(m, result, holds)
  )
  scroll.onscroll = () => {
    v.scroll[m.id] = scroll.scrollLeft
  }
  const section = tint(
    panel(
      'repeat-editor inset',
      header(m, targets, result.button, holds.toggle),
      div('repeat-body', settings(m), scroll)
    ),
    m
  )
  section.classList.toggle('with-values', !!holds.lane)
  section.dataset.module = m.id
  requestAnimationFrame(() => {
    if (section.isConnected) {
      scroll.scrollLeft = v.scroll[m.id] || 0
      $('.repeat-targets', section).scrollLeft = v.targetScroll || 0
    }
  })
  return live(section, (n) => n.classList.toggle('receiving', !!m.channel && !!m.playback))
}

export { repeatEditor, repeatPreview, ruleButton, repeatTarget }
