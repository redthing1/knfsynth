import { limits } from '../../../knf/patch/catalog.js'
import { menu } from '../../fabric/controls.js'
import { cmd, row, short } from '../../fabric/elements.js'
import { symbol } from '../../fabric/symbols.js'
import { chain } from '../../model/chain.js'
import { filterInputChoice } from '../../model/choices.js'
import { chainNodes } from '../../model/patch.js'
import { signalControl } from '../../workspace/controls.js'
import { editor, get, part } from '../../workspace/context.js'
import { audibleItem } from '../../workspace/audition.js'
import { moduleMenu } from '../../workspace/module_items.js'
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

function options(fx) {
  const b = part(fx.id)
  const choose = (name, source) => {
    const input = () => filterInputChoice(editor.session, fx, source)
    const item = audibleItem(name, input, source ? () => editInput(fx.id) : () => open(fx.id))
    if (source?.id === fx.driver && fx.driver) item.current = true
    return item
  }
  const items = b.sources.map((m) => choose(m.name, m))
  if (b.sources.length < limits.chain) items.push(choose('+ Sine', 'new'))
  if (fx.driver) items.push(choose('Disconnect', null))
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
  return row('fm-input', pick, filterLink(source, fx, source.name, 'flat fm-source'))
}

export function filterTargets(m) {
  const targets = chainNodes(part(m.id).fx).filter((fx) => fx.driver === m.id)
  if (!targets.length) return
  if (targets.length === 1) {
    const fx = targets[0]
    return filterLink(m, fx, 'FM → ' + fx.name, 'key feed')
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
