import { modulators } from '../../knf/patch/catalog.js'
import { cmd } from '../fabric/elements.js'
import { valueMenu } from '../fabric/input.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { incoming, spec, targetTypes } from '../model/patch.js'
import { routeActions } from '../panels/connection.js'
import { padActions } from '../panels/performance.js'
import { stripAction } from './strip.js'
import { modActions, partActions, moduleActions } from './actions.js'
import { sendActions } from './groups.js'
import { laneActions } from './insert_actions.js'
import { editor, get } from './context.js'
import { follow } from './navigation.js'

function parameterActions(path, p) {
  if (!path) return []
  const [id, key] = path.split('.')
  const m = get(id)
  const s = editor.session
  if (!m) return []

  const actions = []
  if (targetTypes.has(m.kind) && spec(s.p, m, key)?.span) {
    const count = incoming(s.p, id, key).length
    actions.push({
      name: 'Modulation',
      hint: count ? String(count) : '',
      action: () => follow({ to: id, key })
    })
  }
  if (m.kind === 'macro') actions.push(cmd('Assignments', () => follow({ from: id })))
  const keep = stripAction(path)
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

function actionsFor(m) {
  if (m.kind === 'feed') return sendActions(m)
  if (m.kind === 'lane') return laneActions(m)
  if (m.kind === 'part') return partActions(m)
  if (m.kind === 'pad') return padActions(m)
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
  onContext(root, (target, point) => {
    if (!editor.session || editor.session.pending || target.closest('dialog')) return
    const plotted = point && target.closest('.plot')?.fieldAt?.(point)
    const control =
      plotted ??
      target.closest('[data-control]') ??
      target.closest('.setting')?.querySelector('[data-control]')
    const field = target.closest('.kf-edit') ?? control?.closest('knf-bind')
    if (field?.parameter && !control?.disabled) {
      const extra = parameterActions(control?.dataset.control, field.parameter)
      return valueMenu(field, extra, point, plotted && field.parameter.name)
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
    return openCommands(target.closest('button') ?? owner, m.name, actionsFor(m), point)
  })
}
