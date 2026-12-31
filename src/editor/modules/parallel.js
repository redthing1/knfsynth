import { audioGraph } from '../model/oscillators.js'
import { group, menu, select } from '../fabric/controls.js'
import { Parameter } from '../fabric/parameter.js'
import { $, div, gap, icon, row, span, short } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { labels, defs } from '../../knf/patch/catalog.js'
import { groups } from '../model/groups.js'
import { clamp } from '../model/patch.js'
import { chain } from '../model/chain.js'
import { pathControls } from '../model/pages.js'
import { editor, part, val, sendLabels } from '../workspace/context.js'
import { sendActions, openSender, editSendButton } from '../workspace/sends.js'
import { groupInput, directInputs } from '../workspace/groups.js'
import { level, power, toggle } from '../workspace/controls.js'
import { shortcut, outputLevel } from '../workspace/flow.js'
import { insertButton, insertGap, addPathButton, laneActions } from '../workspace/insert_actions.js'
import { listenOnHold, solo, tap } from '../workspace/listening.js'
import { live, motion, refresh } from '../workspace/live.js'
import { open } from '../workspace/navigation.js'
import { branchInput, divider, stripeControl } from './division.js'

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
    control.dataset.pathControl = key
    const rail = $('.kf-rail', control)
    rail.append(meters(node))
    rail.parentNode.title += ' · Signal before and after level'
  }
  return control
}

function sendRow(m, lane) {
  const names = sendLabels(m)
  const label = names.join(' · ')
  const sender = names.map((name) => span('', name))
  const line = row(
    'feed-strip',
    span('feed-power', power(m), solo(m)),
    editSendButton(m),
    short('Open ' + label, sender, () => openSender(m), 'node-button feed-from'),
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

function pathFaders(stage, card) {
  const pages = (editor.view.together || editor.view).pages
  const saved = pages.get(stage.id)
  let key = pathControls.includes(saved) ? saved : 'level'
  const faders = new Map()
  const choice = new Parameter({
    name: stage.name + ' · Path controls',
    options: pathControls.map((k) => defs.lane[k].name),
    initial: pathControls.indexOf(key),
    change(p) {
      key = pathControls[p.value]
      pages.set(stage.id, key)
      for (const [lane, current] of faders) {
        const next = strip(lane, key)
        current.replaceWith(next)
        faders.set(lane, next)
      }
      refresh()
    }
  })
  card.showField = (field, id) => {
    const index = pathControls.indexOf(field)
    if (index >= 0 && stage.lanes.some((lane) => lane.id === id)) choice.set(index)
  }
  const used = (k) =>
    stage.lanes.some(
      (lane) =>
        val(lane, k) !== defs.lane[k].initial || editor.session.targets.has(lane.id + '.' + k)
    )
  const mark = (button, i) => button.classList.toggle('path-set', used(pathControls[i]))
  const tabs = group(choice, { inspect: (button, i) => live(button, () => mark(button, i)) })
  const menu = select(choice, { arrows: false, icon: 'down', inspect: mark })
  live(menu, (n) =>
    n.classList.toggle(
      'path-set',
      pathControls.some((k) => k !== key && used(k))
    )
  )
  return {
    tabs: row('path-controls', tabs, menu),
    fader(lane) {
      const control = strip(lane, key)
      faders.set(lane, control)
      return control
    }
  }
}

function branch(lane, stage, tools, fader) {
  const b = part(lane.id)
  const grouped = stage.kind === 'groups'
  const label = short('Select ' + lane.name, lane.name, () => open(lane.id), 'flat path-name')
  label.title = lane.name + ' · Hold and slide to hear · M ↑↓ branches · ← → processors'
  listenOnHold(label)
  const line = row('return-strip', power(lane), label)
  line.dataset.lane = lane.id
  const path = div(grouped ? 'branch-row group-row' : 'branch-row', line)
  const sends =
    grouped && !b ? groups.connections(editor.session.p, lane).map((m) => sendRow(m, lane)) : []
  path.append(...sends)

  let current = line
  let steps = row('path-sequence')
  current.append(row('path-chain', steps))
  if (grouped) steps.append(groupInput(lane))
  if (!grouped) {
    steps.append(branchInput(lane, stage))
    if (!lane.fx.length)
      steps.append(live(span('straight', 'Dry'), (n) => (n.hidden = !!val(stage, 'type'))))
  }

  for (const [index, m] of lane.fx.entries()) {
    const next = row('flow-step', insertGap(lane, index, m), processor(m, b))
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
    steps = row('path-sequence')
    current = row('return-strip continued', continuation(m), row('path-chain', steps))
    current.dataset.lane = lane.id
    path.append(child, current)
  }
  current.insertTarget = insertButton(lane)
  steps.after(current.insertTarget)
  if (current !== line) current.append(span('return-to', lane.name))
  current.append(
    toggle(lane, 'invert', { style: 'icon polarity', icon: 'polarity' }),
    tap(lane),
    fader(lane),
    menu(lane.name + ' options', () => laneActions(lane), '', 'plain')
  )
  return live(path, (n) => n.classList.toggle('muted-path', !val(lane, 'on')))
}

function mixer(stage, output = addPathButton(stage)) {
  return row('return-mix', output, gap(), span('mix-name', 'Mix'), strip(stage, 'mix'), tap(stage))
}

function lanes(stage, tools, fader) {
  return stage.lanes.map((lane) => branch(lane, stage, tools, fader))
}

function nestedSplit(m, tools) {
  const box = div('nested-split parallel')
  const { tabs, fader } = pathFaders(m, box)
  const header = divider(m)
  header.append(gap(), tabs)
  box.append(
    header,
    stripeControl(m),
    div('returns nested-paths', lanes(m, tools, fader)),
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
    if (input) link.dataset.band = 'input'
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
    text: input ? span('', '+ FX', span('before-path', ' before')) : '+ FX after',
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

export function mountParallel(card, stage, tools) {
  const { tabs, fader } = pathFaders(stage, card)
  const place = chain.locate(editor.session.p, stage)
  const grouped = stage.kind === 'groups'
  const first = grouped && place.index === 0
  const paths = div('returns', lanes(stage, tools, fader), first && directInputs(place.part))
  paths.dataset.paths = stage.id
  const input = first
    ? row(
        'signal-end split-in',
        span('signal-label', 'Input'),
        span('straight', place.part ? 'All sources' : 'All parts')
      )
    : endpoint(stage, place, true)
  input.append(gap(), row('path-actions', tabs, addPathButton(stage), tap(stage, 'input')))
  const panels = [input]
  if (!grouped) panels.push(stripeControl(stage))
  card.append(...panels, paths, mixer(stage, endpoint(stage, place, false)))
  return card
}
