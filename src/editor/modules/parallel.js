import { menu } from '../fabric/controls.js'
import { $, div, row, span, short } from '../fabric/elements.js'
import { clamp } from '../model/patch.js'
import { chain } from '../model/chain.js'
import { editor, part, val } from '../workspace/context.js'
import { groupInput, directInputs } from '../workspace/groups.js'
import { rename } from '../workspace/commands.js'
import { fader, number, power } from '../workspace/controls.js'
import { series, shortcut } from '../workspace/flow.js'
import { insertButton, laneActions } from '../workspace/insert_actions.js'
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
  const control = fader(node, key, { horizontal: true, length: 92 })
  if (node.kind === 'lane') {
    const rail = $('.kf-rail', control)
    rail.append(meters(node))
    rail.parentNode.title += ' · Signal before and after level'
  }
  return row('return-level', control, number(node, key))
}

function path(lane, grouped) {
  const processors = lane.fx.length
    ? series(lane.fx, part(lane.id), grouped)
    : !grouped && span('straight', 'Dry')
  const steps = row('path-chain', grouped && groupInput(lane), processors)
  const n = row(
    'return-strip',
    power(lane),
    short('Rename ' + lane.name, lane.name, () => rename(lane), 'flat path-name'),
    steps,
    insertButton(lane, { compact: true }),
    tap(lane),
    strip(lane, 'level'),
    menu(lane.name + ' options', () => laneActions(lane), '', 'plain')
  )
  n.dataset.lane = lane.id
  return live(n, (node) => node.classList.toggle('bypassed', !val(lane, 'on')))
}

function connection(place, input) {
  const { fx, index, through, part: b } = place
  const adjacent = fx[index + (input ? -1 : 1)]
  if (adjacent) return shortcut(adjacent, b)

  const parent = through.at(-1)
  if (parent) {
    if (input && parent.stage.kind === 'groups')
      return short(
        'Back to ' + parent.lane.name,
        parent.lane.name,
        () => open(parent.lane.id),
        'node-button'
      )
    if (input) return connection({ ...parent, part: b, through: through.slice(0, -1) }, true)
    return short(
      'Back to ' + parent.stage.name + ' · ' + parent.lane.name,
      parent.stage.name,
      () => open(parent.lane.id),
      'node-button'
    )
  }
  if (!b) return input ? span('straight', 'Dry sum') : shortcut(editor.session.p.main)
  if (input) return shortcut(b.amp, b)
  return short('Open ' + b.name + ' level and send', 'Level', () => open(b.amp.id), 'node-button')
}

function parallelPanel(stage) {
  const place = chain.locate(editor.session.p, stage)
  const grouped = stage.kind === 'groups'
  const paths = div(
    'returns',
    stage.lanes.map((lane) => path(lane, grouped)),
    grouped && directInputs()
  )
  paths.dataset.paths = stage.id
  const endpoint = (input) => {
    if (input && grouped) return span('straight', 'All parts')
    const node = connection(place, input)
    node.dataset.join = stage.id
    node.dataset.side = input ? 'before' : 'after'
    return node
  }
  const mix = row(
    'return-mix',
    tap(stage, 'input'),
    endpoint(true),
    span('connector', '›'),
    row('common-mix', span('mix-name', 'Mix'), strip(stage, 'mix')),
    span('connector', '›'),
    endpoint(false)
  )
  return [paths, mix]
}

export { parallelPanel }
