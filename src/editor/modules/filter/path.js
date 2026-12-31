import { div, gap, head, panel, row, short, span } from '../../fabric/elements.js'
import { symbol } from '../../fabric/symbols.js'
import { chain } from '../../model/chain.js'
import { filterPath } from '../../model/filter_path.js'
import { editor, part, val } from '../../workspace/context.js'
import { flatten, insertButton, splitSeries } from '../../workspace/insert_actions.js'
import { live } from '../../workspace/live.js'
import { tap } from '../../workspace/listening.js'
import { open, openGroup } from '../../workspace/navigation.js'
import { browseChain } from '../../workspace/scroll.js'
import { responseGraph } from './response_graph.js'
import { spectrumButton } from './spectrum.js'

function topology({ stages, splits }) {
  if (!splits.length) return 'Series'
  return stages.length === 1 ? 'Parallel' : 'Combined'
}

export function responseButton(m) {
  if (editor.view.together?.response) return
  const path = filterPath(editor.session.p, m, val)
  if (!path) return
  const title = topology(path)
  const button = short(
    'Edit combined filter response · ' + title,
    'Response',
    () => openGroup('Filter response', path.fields, { response: true }),
    'key response-link'
  )
  button.prepend(symbol('eq'))
  return button
}

function junction(stage, before) {
  const edge = before ? 'Split' : 'Join'
  const jump = short(
    edge + ' · ' + stage.name,
    symbol('merge'),
    () => open(stage.id),
    'flat response-end'
  )
  jump.dataset.listen = stage.id
  if (before) jump.dataset.band = 'input'
  return jump
}

function labels(path, controls) {
  const strip = row('desk-items')
  const items = new Map(controls.map((c) => [c.m, c]))
  function addSeries(stages) {
    for (const [index, m] of stages.entries()) {
      if (index) strip.append(span('connector', '›'))
      if (m.kind === 'parallel') {
        strip.append(junction(m, true))
        for (const [i, lane] of m.lanes.entries()) {
          if (i) strip.append(span('branch-boundary'))
          if (lane.fx.length) addSeries(lane.fx)
          else {
            const dry = short(lane.name, lane.name, () => open(lane.id), 'flat route-dry')
            dry.dataset.listen = lane.id
            strip.append(dry)
          }
        }
        strip.append(junction(m, false))
        continue
      }

      strip.append(items.get(m).button)
      if (path.splits.length) continue

      const before = chain.locate(editor.session.p, m)
      const lane = before.through.at(-1)?.lane
      strip.append(
        insertButton(lane || before.part, {
          index: before.index + 1,
          source: before.source,
          name: 'Insert after ' + m.name
        })
      )
    }
  }
  addSeries(path.stages)
  return browseChain(strip)
}

function changeTopology(path) {
  const { filters, stages, splits } = path
  const owner = part(filters[0].id)
  const { session } = editor
  const both = owner && session.local ? ' · both strokes' : ''
  if (!splits.length) {
    if (
      chain.modSource(owner, filters[0]) ||
      chain.freeSlots(session.p, owner) < filters.length + 1
    )
      return
    const name = 'Run ' + filters.length + ' filters in parallel at equal levels' + both
    return short(name, 'Run in parallel' + both, () => splitSeries(filters[0], filters.length))
  }

  if (stages.length !== 1 || splits.length !== 1) return
  const [stage] = stages
  const name = 'Remove the mixer and run ' + filters.length + ' filters in series' + both
  const action = short(name, 'Run in series' + both, () => flatten(stage))
  return live(action, () => {
    action.hidden = !chain.equalBranches(session.p, stage)
  })
}

export function responsePanel(path) {
  const result = path.stages.at(-1)
  const title = head(
    'module-title',
    span('response-name', topology(path)),
    changeTopology(path),
    gap(),
    span('response-label', 'Small signal'),
    spectrumButton(path.stages),
    tap(result)
  )
  const { plot, controls } = responseGraph(path)
  const strip = labels(path, controls)
  const n = panel('module combined-response', title, div('response-plot', plot), strip)
  if (!path.splits.length) n.classList.add('series')
  return n
}
