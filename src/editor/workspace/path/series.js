import { feedbackPaths } from '../../../knf/patch/catalog.js'
import { div, gap, icon, row, short, span } from '../../fabric/elements.js'
import { symbol } from '../../fabric/symbols.js'
import { chain } from '../../model/chain.js'
import { groups } from '../../model/groups.js'
import { branchInput } from '../../modules/division.js'
import { editor, val } from '../context.js'
import { number } from '../controls.js'
import { neighbours } from './preview.js'
import { pathMeter } from './meters.js'
import { shortcut } from './links.js'
import { insertButton, insertGap, addPathButton } from '../insert_actions.js'
import { listenOnHold, tap } from '../listening.js'
import { live } from '../live.js'
import { open } from '../navigation.js'
import { sendLink } from '../sends.js'

export function line(style, ...items) {
  return row('path-step ' + style, ...items)
}

// One outlet per step. The first gap sits on the incoming signal and
// the last belongs to the join or processor that actually feeds it.
export function sequence(owner, source) {
  const order = chain.orderAt(editor.session.p, { owner, source })
  const scope = source ? source.name + ' · Mod FX' : owner?.name || 'Shared'
  function at(index, text = '+') {
    const from = order[index - 1]
    const to = order[index]
    const before = from?.name || scope
    const after = to?.name || (source ? 'Mod' : owner?.kind === 'lane' ? 'Level' : 'Out')
    const title = (from ? 'After ' + before : 'Before ' + after) + ' · ' + scope
    const button = insertButton(owner, { source, index, text, name: title })
    if (!button.disabled) button.title = before + ' → FX → ' + after
    if (to) {
      if (text === '+') button.dataset.between = ''
      button.dataset.listen = to.id
      button.dataset.band = 'input'
    } else if (owner) button.dataset.listen = owner.id
    return button
  }
  return { owner, order, at }
}

export function moduleLink(m, part, band) {
  const button = shortcut(m, part, band)
  button.classList.add('path-module')
  button.dataset.listen = m.id
  if (band) button.dataset.band = 'band'
  return button
}

// keep the append button beside the last effect when a mixer row wraps.
export function branchSteps(lane, part) {
  const path = sequence(lane)
  const end = path.at(path.order.length)
  if (!path.order.length) return end
  return path.order.map((m, i) =>
    row('lane-step', insertGap(lane, i, m), moduleLink(m, part), i === path.order.length - 1 && end)
  )
}

function disclosure(m, content) {
  const { collapsed } = editor.view
  const button = icon(
    'Show ' + m.name,
    'right',
    () => {
      if (collapsed.has(m.id)) collapsed.delete(m.id)
      else collapsed.add(m.id)
      update()
    },
    'plain path-fold'
  )
  function update() {
    content.hidden = collapsed.has(m.id)
    button.setAttribute('aria-expanded', !content.hidden)
    button.title = (content.hidden ? 'Expand ' : 'Fold ') + m.name
    button.setAttribute('aria-label', button.title)
  }
  button.reveal = () => {
    collapsed.delete(m.id)
    update()
  }
  update()
  return button
}

function branch(b, stage, lane, inputs) {
  const path = sequence(lane)
  const parallel = stage.kind === 'parallel'
  const label = short(
    'Edit ' + lane.name + ' in ' + stage.name,
    lane.name,
    () => open(lane.id),
    'flat path-lane'
  )
  label.append(pathMeter(lane))
  label.dataset.lane = lane.id
  label.dataset.listen = lane.id
  listenOnHold(label)
  const body = div('path-children')
  if (!parallel) {
    if (groups.mixer(b || editor.session.p) === stage) body.append(...inputs(lane))
    if (!b) {
      for (const send of groups.connections(editor.session.p, lane))
        body.append(sendLink(send, true))
    }
  }
  if (path.order.length) body.append(steps(b, path))
  const fold = body.childElementCount ? disclosure(lane, body) : span('path-indent')
  const header = line(
    'path-branch-head',
    fold,
    label,
    parallel && branchInput(lane, stage),
    !path.order.length && parallel && span('path-dry', 'Dry'),
    number(lane, 'level'),
    tap(lane),
    path.at(0)
  )
  const block = div('path-branch', header, body)
  block.dataset.branch = lane.id
  return live(block, (n) => n.classList.toggle('muted', !val(lane, 'on')))
}

function split(b, stage, next, inputs) {
  const branches = div('path-branches')
  if (stage.kind === 'groups' && groups.mixer(b || editor.session.p) === stage) {
    const direct = inputs()
    if (direct.length) {
      const children = div('path-children', direct)
      const group = { id: stage.id + '/direct', name: 'Direct' }
      branches.append(
        div(
          'path-direct',
          line('path-branch-head', disclosure(group, children), 'Direct'),
          children
        )
      )
    }
  }
  for (const lane of stage.lanes) branches.append(branch(b, stage, lane, inputs))

  const title = line(
    'path-split',
    disclosure(stage, branches),
    moduleLink(stage, b),
    addPathButton(stage)
  )
  const [from, to] = neighbours(next.destination, b)
  if (!next.disabled) next.title = from + ' → FX → ' + to
  const join = short(
    'Open ' + stage.name + ' mixer · ' + from + ' → ' + to,
    [symbol('merge'), span('path-destination', 'Join → ' + to)],
    () => open(stage.id),
    'flat path-join'
  )
  join.dataset.join = stage.id
  join.dataset.listen = stage.id
  const tail = line('path-tail', join, gap(), tap(stage), next)
  const section = div('path-fork', title, branches, tail)
  section.dataset.split = stage.id
  return section
}

export function steps(b, path, { start = 0, inputs, root = false } = {}) {
  const block = div('path-series')
  for (const [index, m] of path.order.entries()) {
    if (index < start) continue
    const end = index + 1 === path.order.length
    const next = path.at(index + 1, root && end ? '+ FX' : '+')
    if (chain.isMixer(m)) {
      block.append(split(b, m, next, inputs))
      continue
    }

    block.append(line('path-processor', moduleLink(m, b), tap(m), next))
    if (m.fx?.length && feedbackPaths[m.kind]) {
      const loop = sequence(m)
      const title = line('path-loop', '↻', feedbackPaths[m.kind], gap(), loop.at(0))
      block.append(div('path-children', title, steps(b, loop)))
    }
  }
  return block
}
