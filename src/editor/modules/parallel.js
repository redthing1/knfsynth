import { menu } from '../fabric/controls.js'
import { $, div, gap, icon, row, span, short } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { labels, defs } from '../../knf/patch/catalog.js'
import { groups } from '../model/groups.js'
import { clamp } from '../model/patch.js'
import { chain } from '../model/chain.js'
import { editor, part, val, partName } from '../workspace/context.js'
import { groupInput, directInputs, sendActions } from '../workspace/groups.js'
import { level, power } from '../workspace/controls.js'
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

function sendRow(b, lane) {
  const m = groups.feed(b, lane)
  const label = partName(b)
  const line = row(
    'feed-strip',
    span('feed-power', power(m)),
    span('straight', 'Send'),
    short('Open ' + label, label, () => open(b.amp.id), 'node-button feed-from'),
    tap(m),
    strip(m, 'level'),
    menu(b.name + ' → ' + lane.name + ' options', () => sendActions(m), '', 'plain')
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

function branch(lane, stage, nest) {
  const b = part(lane.id)
  const grouped = stage.kind === 'groups'
  const processors = row('path-chain')
  if (grouped) processors.append(groupInput(lane))
  if (!lane.fx.length && !grouped) processors.append(span('straight', 'Dry'))
  const inside = []
  for (const [index, m] of lane.fx.entries()) {
    const gap = insertButton(lane, {
      index,
      name: 'Insert before ' + m.name + ' on ' + lane.name,
      destination: lane.name + ' · Before ' + m.name,
      text: '›'
    })
    gap.classList.add('path-gap')
    gap.replaceChildren()
    const step = row('flow-step', gap, processor(m, b))
    if (nest && chain.isMixer(m)) {
      const child = nest(m)
      step.append(foldButton(m, lane, child))
      inside.push(child)
    }
    processors.append(step)
  }
  const last = lane.fx.at(-1)
  processors.append(
    insertButton(lane, { destination: last ? lane.name + ' · After ' + last.name : lane.name })
  )
  const name = short('Select ' + lane.name, lane.name, () => open(lane.id), 'flat path-name')
  const line = row(
    'return-strip',
    power(lane),
    name,
    processors,
    tap(lane),
    strip(lane, 'level'),
    menu(lane.name + ' options', () => laneActions(lane), '', 'plain')
  )
  line.dataset.lane = lane.id
  live(line, (n) => n.classList.toggle('bypassed', !val(lane, 'on')))
  const sends =
    grouped && !b ? groups.senders(editor.session.p, lane).map((b) => sendRow(b, lane)) : []
  return div(grouped ? 'branch-row group-row' : 'branch-row', line, sends, inside)
}

function connection(place, input) {
  const { fx, index, through, part: b } = place
  const adjacent = fx[index + (input ? -1 : 1)]
  if (b && !through.length && (place.stage.kind === 'groups' || adjacent?.kind === 'groups'))
    return shortcut(b.amp, b)
  if (adjacent) return shortcut(adjacent, b)
  const parent = through.at(-1)
  if (parent) {
    const lane = parent.lane
    return short(
      'Back to ' + parent.stage.name + ' · ' + lane.name,
      input ? lane.name : lane.name + ' level',
      () => open(lane.id),
      'node-button'
    )
  }
  if (!b) return input ? span('straight', 'Dry sum') : shortcut(editor.session.p.main)
  return input ? shortcut(b.amp, b) : outputLevel(b)
}

function endpoint(stage, place, input) {
  const before = place.index
  const parent = place.through.at(-1)?.lane || place.part
  const where = (input ? 'Before ' : 'After ') + stage.name
  const sourceJoin = stage.kind === 'groups' && parent
  const add = insertButton(parent, {
    index: before + Number(!input),
    name: sourceJoin
      ? 'Insert after ' + parent.amp.name
      : (input ? 'Insert before ' : 'Insert after ') + stage.name,
    destination: sourceJoin
      ? 'After ' + parent.amp.name
      : parent?.kind === 'lane'
        ? parent.name + ' · ' + where
        : where
  })
  const { part: b } = place
  const connected = connection(place, input)
  const sources =
    input && !before && !place.through.length && b ? b.sources.filter((m) => !m.to) : []
  const feed = sources.length === 1 ? [shortcut(sources[0], b), span('connector', '›')] : []
  const arrow = () => span('connector', '›')
  const link = row(
    'signal-end ' + (input ? 'split-in' : 'split-out'),
    span('signal-label', symbol('merge'), input ? 'Split' : 'Join'),
    ...(input
      ? [...feed, connected, arrow(), add, gap(), tap(stage, 'input')]
      : sourceJoin
        ? [connected, arrow(), add]
        : [add, arrow(), connected])
  )
  link.dataset.join = stage.id
  link.dataset.side = input ? 'before' : 'after'
  return link
}

function parallelPanel(stage, nest) {
  const place = chain.locate(editor.session.p, stage)
  const grouped = stage.kind === 'groups'
  const paths = div(
    'returns',
    stage.lanes.map((lane) => branch(lane, stage, nest)),
    grouped && directInputs(place.part)
  )
  if (nest && place.through.length) paths.classList.add('nested-paths')
  else paths.dataset.paths = stage.id
  const input = grouped
    ? row(
        'signal-end split-in',
        span('signal-label', 'Input'),
        span('straight', place.part ? 'All sources' : 'All parts'),
        gap(),
        tap(stage, 'input')
      )
    : endpoint(stage, place, true)
  const add = addPathButton(stage)
  const mix = row(
    'return-mix',
    add,
    gap(),
    span('mix-name', 'Mix'),
    strip(stage, 'mix'),
    tap(stage)
  )
  return [input, paths, mix, endpoint(stage, place, false)]
}

export { parallelPanel }
