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
import { inputList } from '../../workspace/input_list.js'
import { pickerButton, showPicker } from '../../workspace/module_picker.js'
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

function amount(fx) {
  return new Parameter({ ...defs.filter.fm, initial: filterDepth(editor.session, fx) })
}

function chooseSource(anchor, name, fx) {
  const depth = amount(fx)
  const b = part(fx.id)
  const items = b.sources.map((m) => connect(m.name, fx, m, depth))
  if (b.sources.length < limits.chain) items.push(connect('+ Sine', fx, 'new', depth))
  if (fx.driver) items.push({ ...connect('Disconnect', fx, null), separate: true })
  const inputs = inputList(name)
  inputs.show(items, depth)
  showPicker(anchor, name, null, inputs.list)
}

export function filterInput(fx) {
  const owner = part(fx.id)
  if (!owner || chain.modSource(owner, fx)) return
  const source = get(fx.driver)
  const name = 'Filter FM input · ' + fx.name
  const pick = pickerButton(
    name,
    source ? 'FM' : '+ FM',
    (anchor) => chooseSource(anchor, name, fx),
    'key fm-select'
  )
  if (!source) return pick
  pick.append(symbol('down'))
  const label = filterLink(source, fx, source.name, 'flat fm-source')
  return row('fm-input', pick, listenLabel(label, source))
}

export function filterDestinations(source) {
  const owner = part(source.id)
  const items = filterInputs(owner)
    .filter((fx) => !fx.driver)
    .map((fx) => connect(fx.name, fx, source, amount(fx)))
  if (chain.freeSlots(editor.session.p, owner) > 0) {
    const depth = amount()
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
