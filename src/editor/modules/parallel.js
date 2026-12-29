import { audioGraph } from '../model/oscillators.js'
import { menu } from '../fabric/controls.js'
import { openMenu } from '../fabric/menu.js'
import { $, div, gap, icon, row, span, short } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { labels, defs, splitInputs } from '../../knf/patch/catalog.js'
import { groups } from '../model/groups.js'
import { clamp } from '../model/patch.js'
import { chain } from '../model/chain.js'
import { editor, part, val, sendName } from '../workspace/context.js'
import { sendActions, openSender, editSendButton } from '../workspace/sends.js'
import { groupInput, directInputs } from '../workspace/groups.js'
import { level, number, power } from '../workspace/controls.js'
import { shortcut, outputLevel } from '../workspace/flow.js'
import { insertButton, addPathButton, laneActions } from '../workspace/insert_actions.js'
import { tap } from '../workspace/listening.js'
import { live, motion } from '../workspace/live.js'
import { open } from '../workspace/navigation.js'

function meters(lane) {
  const before = span('before')
  const after = span('after')
  const bar = span('path-meter', before, after)
  const scale = (peak) => 'scaleX(' + (peak ? clamp(1 + Math.log10(peak) / 3) : 0) + ')'
  return motion(bar, (info) => {
    const peaks = info.levels?.[lane.id]
    before.style.transform = scale(peaks?.input)
    after.style.transform = scale(peaks?.output)
  })
}

function strip(node, key) {
  const control = level(node, key, 'return-level')
  if (node.kind === 'lane') {
    const rail = $('.kf-rail', control)
    rail.append(meters(node))
    rail.parentNode.title += ' · Signal before and after level'
  }
  return control
}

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
    const node = number(stage, control)
    return live(span('split-setting', node), (n) => {
      n.hidden = splitInputs[val(stage, 'type')].control !== control
    })
  })
  return row('division', select, controls)
}

function branchInput(lane, stage) {
  const names = () => {
    const ports = splitInputs[val(stage, 'type')].ports
    return ports ? [defs.lane.input.options[0], ...ports] : []
  }
  return splitChoice(lane, 'input', names, (i) => editor.session.update(lane, 'input', i))
}

function sendRow(m, lane) {
  const label = sendName(m)
  const line = row(
    'feed-strip',
    span('feed-power', power(m)),
    editSendButton(m),
    short('Open ' + label, label, () => openSender(m), 'node-button feed-from'),
    tap(m),
    strip(m, 'level'),
    menu(label + ' → ' + lane.name + ' options', () => sendActions(m), '', 'plain')
  )
  line.dataset.feed = m.id
  return live(line, (n) => n.classList.toggle('bypassed', !val(m, 'on')))
}

function foldButton(m, lane, child) {
  const { collapsed } = editor.view
  const toggle = () => {
    if (collapsed.has(m.id)) {
      collapsed.delete(m.id)
      open(m.id)
    } else {
      collapsed.add(m.id)
      open(lane.id)
    }
  }
  const key = icon('Show branches', 'down', toggle, 'flat path-fold')
  function sync() {
    const folded = collapsed.has(m.id)
    if (child.hidden === folded && key.hasAttribute('aria-expanded')) return
    child.hidden = folded
    key.setAttribute('aria-expanded', String(!folded))
    key.title = (folded ? 'Expand ' : 'Fold ') + m.name + ' on ' + lane.name
    key.setAttribute('aria-label', key.title)
    key.replaceChildren(symbol(folded ? 'right' : 'down'))
  }
  child.syncFold = sync
  sync()
  return live(key, sync)
}

function processor(m, b) {
  const n = shortcut(m, b)
  if (!chain.isMixer(m)) {
    const detail = span('processor-type')
    live(detail, () => {
      const key = m.kind === 'body' ? 'mode' : 'type'
      const mode = defs[m.kind][key]?.options?.[val(m, key)] || labels[m.kind]
      const text = m.name !== mode ? mode : ''
      if (detail.textContent !== text) detail.textContent = text
    })
    n.append(detail)
  }
  return n
}

function before(lane, index) {
  const m = lane.fx[index]
  const gap = insertButton(lane, {
    index,
    name: 'Insert before ' + m.name + ' on ' + lane.name,
    text: '›'
  })
  gap.classList.add('path-gap')
  gap.replaceChildren()
  return gap
}

function continuation(stage) {
  const join = short(
    'Back to ' + stage.name,
    'Join',
    () => open(stage.id),
    'flat join signal-label'
  )
  join.prepend(symbol('merge'))
  join.dataset.join = stage.id
  join.dataset.side = 'after'
  return join
}

function branch(lane, stage, tools) {
  const b = part(lane.id)
  const grouped = stage.kind === 'groups'
  const label = short('Select ' + lane.name, lane.name, () => open(lane.id), 'flat path-name')
  const line = row('return-strip', power(lane), label)
  line.dataset.lane = lane.id
  const path = div(grouped ? 'branch-row group-row' : 'branch-row', line)
  const sends =
    grouped && !b ? groups.connections(editor.session.p, lane).map((m) => sendRow(m, lane)) : []
  path.append(...sends)

  let current = line
  let steps = row('path-chain')
  current.append(steps)
  if (grouped) steps.append(groupInput(lane))
  if (!grouped) {
    steps.append(branchInput(lane, stage))
    if (!lane.fx.length)
      steps.append(live(span('straight', 'Dry'), (n) => (n.hidden = !!val(stage, 'type'))))
  }

  for (const [index, m] of lane.fx.entries()) {
    const next = row('flow-step', before(lane, index), processor(m, b))
    steps.append(next)
    if (!tools || !chain.isMixer(m)) continue

    // the next processor hears the sum. place it below all the branches
    // instead of asking the player to jump back to a row above them.
    const child = nestedSplit(m, tools)
    next.append(foldButton(m, lane, child))
    current.classList.add('into-split')
    current.dataset.insertGap = index
    current.dataset.owner = lane.id
    current.append(tap(m, 'input'), row('split-tools', ...tools(m)))
    steps = row('path-chain')
    current = row('return-strip continued', continuation(m), steps)
    current.dataset.lane = lane.id
    path.append(child, current)
  }
  current.insertTarget = insertButton(lane)
  steps.append(current.insertTarget)
  if (current !== line) current.append(span('return-to', lane.name))
  current.append(
    tap(lane),
    strip(lane, 'level'),
    menu(lane.name + ' options', () => laneActions(lane), '', 'plain')
  )
  return live(path, (n) => n.classList.toggle('muted-path', !val(lane, 'on')))
}

function mixer(stage, output = addPathButton(stage)) {
  return row('return-mix', output, gap(), span('mix-name', 'Mix'), strip(stage, 'mix'), tap(stage))
}

function lanes(stage, tools) {
  return stage.lanes.map((lane) => branch(lane, stage, tools))
}

function nestedSplit(m, tools) {
  const box = div(
    'nested-split parallel',
    divider(m),
    div('returns nested-paths', lanes(m, tools)),
    mixer(m)
  )
  box.dataset.module = m.id
  return live(box, (n) => n.classList.toggle('bypassed', !val(m, 'on')))
}

function connection(place, input) {
  const { order, index, through, part: b } = place
  const adjacent = order[index + (input ? -1 : 1)]
  if (adjacent) return shortcut(adjacent, b)
  const parent = through.at(-1)
  if (parent) {
    const lane = parent.lane
    const link = short(
      'Back to ' + parent.stage.name + ' · ' + lane.name,
      input ? lane.name : lane.name + ' level',
      () => open(lane.id),
      'node-button'
    )
    link.dataset.listen = lane.id
    return link
  }
  if (!b) return input ? span('straight', 'Dry sum') : shortcut(editor.session.p.main)
  if (!input) return outputLevel(b)
  const graph = audioGraph(b)
  const sources = b.sources.filter((m) => !graph.outputs(m).length)
  return sources.length === 1 ? shortcut(sources[0], b) : span('straight', 'Sources')
}

function endpoint(stage, place, input) {
  const before = place.index
  const parent = place.through.at(-1)?.lane || place.part
  const add = insertButton(parent, {
    index: before + Number(!input),
    text: input ? '+ FX before' : '+ FX after',
    name: (input ? 'Insert before ' : 'Insert after ') + stage.name
  })
  const connected = connection(place, input)
  const arrow = () => span('connector', '›')
  const link = row(
    'signal-end ' + (input ? 'split-in' : 'split-out'),
    span(
      'signal-label',
      symbol('merge'),
      input ? (stage.kind === 'groups' ? 'Main' : 'Split') : 'Join'
    ),
    ...(input ? [connected, arrow(), add] : [add, arrow(), connected])
  )
  link.dataset.join = stage.id
  link.insertTarget = add
  return link
}

function parallelPanel(stage, tools) {
  const place = chain.locate(editor.session.p, stage)
  const grouped = stage.kind === 'groups'
  const first = grouped && place.index === 0
  const paths = div('returns', lanes(stage, tools), first && directInputs(place.part))
  paths.dataset.paths = stage.id
  const input = first
    ? row(
        'signal-end split-in',
        span('signal-label', 'Input'),
        span('straight', place.part ? 'All sources' : 'All parts')
      )
    : endpoint(stage, place, true)
  input.append(gap(), addPathButton(stage), tap(stage, 'input'))
  return [input, paths, mixer(stage, endpoint(stage, place, false))]
}

export { parallelPanel }
