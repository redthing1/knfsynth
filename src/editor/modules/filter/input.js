import { defs, limits } from '../../../knf/patch/catalog.js'
import { menu } from '../../fabric/controls.js'
import { cmd, row, short } from '../../fabric/elements.js'
import { Parameter } from '../../fabric/parameter.js'
import { symbol } from '../../fabric/symbols.js'
import { chain } from '../../model/chain.js'
import { addFilterTarget, filterDepth, filterInputChoice } from '../../model/choices.js'
import { filterInputs } from '../../model/mod_path.js'
import { signalControl } from '../../workspace/controls.js'
import { editor, get, part } from '../../workspace/context.js'
import { audibleItem } from '../../workspace/audition.js'
import { moduleMenu } from '../../workspace/module_items.js'
import { listenLabel } from '../../workspace/listen_path.js'
import { editInput, open, openGroup } from '../../workspace/navigation.js'

export function filterLink(source, fx, caption = 'FM →', style = 'flat audio-link') {
  const button = short(
    'Edit ' + source.name + ' and ' + fx.name + ' together',
    caption,
    () => editInput(fx.id),
    style
  )
  return signalControl(button, fx, 'fm')
}

function connect(name, fx, source, depth) {
  const input = () => filterInputChoice(editor.session, fx, source, depth?.value)
  const item = audibleItem(name, input, source ? () => editInput(fx.id) : () => open(fx.id))
  if (fx.driver && source?.id === fx.driver) item.current = true
  item.depth = depth
  return item
}

function options(fx) {
  const b = part(fx.id)
  const items = b.sources.map((m) => connect(m.name, fx, m))
  if (b.sources.length < limits.chain) items.push(connect('+ Sine', fx, 'new'))
  if (fx.driver) items.push(connect('Disconnect', fx, null))
  return items
}

export function filterInput(fx) {
  const owner = part(fx.id)
  if (!owner || chain.modSource(owner, fx)) return
  const source = get(fx.driver)
  const name = 'Filter FM input · ' + fx.name
  const pick = moduleMenu(name, () => options(fx), source ? 'FM' : '+ FM', 'key fm-select')
  if (!source) return pick
  pick.append(symbol('down'))
  const label = filterLink(source, fx, source.name, 'flat fm-source')
  return row('fm-input', pick, listenLabel(label, source))
}

export function filterDestinations(source) {
  const owner = part(source.id)
  const initial = (fx) =>
    new Parameter({ ...defs.filter.fm, initial: filterDepth(editor.session, fx) })
  const items = filterInputs(owner)
    .filter((fx) => !fx.driver)
    .map((fx) => connect(fx.name, fx, source, initial(fx)))
  if (chain.freeSlots(editor.session.p, owner) > 0) {
    const depth = initial()
    const add = () => addFilterTarget(editor.session, source, depth.value)
    items.push({ ...audibleItem('+ Filter', add, (fx) => editInput(fx.id)), depth })
  }
  for (const item of items) item.hint = 'Cutoff'
  return items
}

export function filterTargets(m) {
  const targets = filterInputs(part(m.id)).filter((fx) => fx.driver === m.id)
  if (!targets.length) return
  if (targets.length === 1) {
    const fx = targets[0]
    return listenLabel(filterLink(m, fx, 'FM → ' + fx.name, 'key feed'), fx)
  }
  return menu(
    'Filters driven by ' + m.name,
    () => [
      cmd('Edit together', () =>
        openGroup('Filter FM', [m.id + '.level', ...targets.map((fx) => fx.id + '.fm')])
      ),
      ...targets.map((fx) => cmd(fx.name, () => editInput(fx.id)))
    ],
    'FM → ' + targets.length,
    'key feed'
  )
}
