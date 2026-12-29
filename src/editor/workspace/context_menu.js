import { modulators } from '../../knf/patch/catalog.js'
import { cmd } from '../fabric/elements.js'
import { valueMenu } from '../fabric/input.js'
import { holdForMenu, onContext, openCommands } from '../fabric/menu.js'
import { address, incoming, spec, targetTypes } from '../model/patch.js'
import { routeActions } from '../panels/connection.js'
import { padActions, strokeActions } from '../panels/performance.js'
import { stripAction } from './strip.js'
import { movementActions, modActions, partActions, moduleActions } from './actions.js'
import { sendActions } from './sends.js'
import { laneActions } from './insert_actions.js'
import { editor, get, param } from './context.js'
import { follow } from './navigation.js'

function parameterActions(p) {
  const { node: m, key } = p
  if (!m) return []
  const { id } = m
  const s = editor.session

  const actions = []
  if (targetTypes.has(m.kind) && spec(s.p, m, key)?.span) {
    const count = incoming(s.p, id, key).length
    actions.push({
      name: 'Modulation',
      hint: count ? String(count) : '',
      action: () => follow({ to: id, key })
    })
  }
  if (key === 'ratio')
    actions.push(
      cmd('Intervals…', (anchor) => {
        const intervals = [1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4, 1, 5 / 4, 4 / 3, 3 / 2]
        const selected = p.format()
        const items = intervals.concat(2, 3, 4, 5, 6, 7, 8).map((ratio) => ({
          name: p.format(ratio),
          current: p.format(ratio) === selected,
          action: () => p.set(ratio)
        }))
        openCommands(anchor, 'Frequency ratio', items)
      })
    )
  if (m.kind === 'macro') actions.push(...movementActions(m))
  const keep = stripAction(address(m, key))
  if (keep) actions.push(keep)
  if (s.local && s.applies(m) && s.has(m, key)) {
    actions.push({
      name: 'Return to shared',
      hint: p.format(m[key]),
      action: () => s.clearLocal(m, key)
    })
  }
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

const subjects = [
  'module',
  'jump',
  'lane',
  'join',
  'feed',
  'source',
  'part',
  'chain',
  'zone',
  'pad',
  'mix'
]
const selector = subjects.map((key) => '[data-' + key + ']').join(',')

export function contextMenus(root) {
  // Leave the playing surface free for sustained hits.
  holdForMenu(
    root,
    `
    button[data-target], .preset, .node-title, .part-name, .zone-name, .rack-bar .fold, :is(span,button)[data-part],
    .pad-select, .mix-name, [data-pad]:not(.pad,.key), .pattern-grid .cell, .strip-card .origin
  `
  )
  onContext(root, (target, point) => {
    if (!editor.session || editor.session.pending || target.closest('dialog')) return
    const plot = point && target.closest('.plot')
    const plotted = plot?.fieldAt?.(point)
    if (plotted) return valueMenu(plot, parameterActions(plotted), point, plotted)
    const control =
      target.closest('[data-control]') ??
      target.closest('.setting')?.querySelector('[data-control]')
    const field = target.closest('.kf-edit') ?? control?.closest('knf-bind')
    if (field?.parameter && !control?.disabled)
      return valueMenu(field, parameterActions(field.parameter), point)

    if (control?.matches('button[data-target]')) {
      const [id, key] = control.dataset.target.split('.')
      const amount = param(get(id), key)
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

    // a source in a part and that same source on the map share an identity.
    const owner = target.closest(selector)
    if (!owner) return
    const key = subjects.find((k) => Object.hasOwn(owner.dataset, k))
    const m = get(owner.dataset[key])
    if (!m) return
    const actions = actionsFor(m, owner.dataset.stroke)
    return openCommands(target.closest('button') ?? owner, m.name, actions, point)
  })
}
