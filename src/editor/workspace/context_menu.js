import { isOscillator, modulators } from '../../knf/patch/catalog.js'
import { cmd } from '../fabric/elements.js'
import { valueMenu } from '../fabric/input.js'
import { holdForMenu, onContext, openCommands } from '../fabric/menu.js'
import { address, incoming, spec, targetTypes } from '../model/patch.js'
import { strokeCommands } from '../model/stroke_compare.js'
import { intervalAction } from '../modules/intervals.js'
import { routeActions } from '../panels/connection.js'
import { padActions, strokeActions } from '../panels/performance.js'
import { stripAction } from './strip.js'
import { hostAction, movementActions, modActions, partActions, moduleActions } from './actions.js'
import { sendActions } from './sends.js'
import { laneActions } from './insert_actions.js'
import { editor, get } from './context.js'
import { names, subjectAt } from './subjects.js'
import { follow } from './navigation.js'
import { matchLevel } from './level_match.js'
import { tapAction } from './mod_tap.js'
import { keepWave } from './cycle_picker.js'
import { shapeFromTake } from './capture.js'
import { keepMove } from './hand.js'

function parameterActions(p, plot = false) {
  const { node: m, key } = p
  if (!m) return []
  const { id } = m
  const s = editor.session

  const actions = []
  if (['trim', 'push', 'cells', 'bias', 'cut', 'drive', 'mix'].includes(key)) {
    const match = matchLevel(m)
    if (match) actions.push(match)
  }
  if (targetTypes.has(m.kind) && spec(s.p, m, key)?.span) {
    const move = keepMove(p, plot)
    if (move) actions.push(move)
    const count = incoming(s.p, id, key).length
    actions.push({
      name: 'Modulation',
      hint: count ? String(count) : '',
      action: () => follow({ to: id, key })
    })
    const shape = shapeFromTake(m, key)
    if (shape) actions.push(shape)
  }
  if ((m.kind === 'wire' && key === 'depth') || (m.driver && key === 'fm')) {
    const action = tapAction(m)
    if (action) actions.push(action)
  }
  const tuning = intervalAction(p)
  if (tuning) actions.push(tuning)
  if (m.kind === 'macro') actions.push(...movementActions(m))
  const keep = stripAction(address(m, key))
  if (keep) actions.push(keep)
  const host = hostAction(m, key)
  if (host) actions.push(host)
  if (s.local && s.applies(m)) actions.push(...strokeCommands(s, m, key, s.local))
  if (m.kind === 'route') actions.push(...routeActions(m))
  return actions
}

function actionsFor(m, stroke) {
  if (m.kind === 'feed') return sendActions(m)
  if (m.kind === 'lane') return laneActions(m)
  if (m.kind === 'part') return partActions(m)
  if (m.kind === 'pad') return stroke ? strokeActions(m, stroke) : padActions(m)
  if (m.kind === 'input') return [cmd('Assignments', () => follow({ from: m.id }))]
  if (modulators.includes(m.kind)) return modActions(m)
  if (targetTypes.has(m.kind)) return moduleActions(m)
  return []
}

export function contextMenus(root) {
  // Leave the playing surface free for sustained hits.
  holdForMenu(
    root,
    `
    .preset, .capture-output, ${names}, [data-pad]:not(.pad,.key),
    .pattern-grid .cell, .strip-card .origin, .stroke-cell .flat, .contact-name
  `
  )
  onContext(root, (target, point) => {
    if (!editor.session || editor.session.pending) return
    if (target.closest('dialog')) {
      const field = target.closest('.kf-edit')
      if (field?.parameter) return valueMenu(field, [], point)
      return
    }
    const plot = point && target.closest('.plot,.plot-field')
    const plotted = plot?.fieldAt?.(point)
    if (plotted) {
      const actions = parameterActions(plotted, true)
      if (plot.plotActions) actions.unshift(...plot.plotActions(plotted, point))
      if (isOscillator(plotted.node)) actions.push(keepWave(plotted.node))
      return valueMenu(plot, actions, point, plotted)
    }
    const control =
      target.closest('[data-control]') ??
      target.closest('.setting')?.querySelector('[data-control]')
    const field = target.closest('.kf-edit') ?? control?.closest('knf-bind')
    if (field?.parameter && !control?.disabled)
      return valueMenu(field, parameterActions(field.parameter), point)

    if (control?.matches('button[data-target]')) {
      const amount = control.parameter
      return valueMenu(control, parameterActions(amount), point, amount)
    }

    const route = get(target.closest('[data-route]')?.dataset.route)
    if (route && !target.closest('[data-source]')) {
      return openCommands(
        target.closest('button') ?? target,
        'Connection',
        routeActions(route),
        point
      )
    }

    const { owner, node: m, stroke } = subjectAt(target)
    if (!m) return
    const actions = actionsFor(m, stroke)
    return openCommands(target.closest('button') ?? owner, m.name, actions, point)
  })
}
