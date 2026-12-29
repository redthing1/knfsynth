import { contactLaunch, limits } from '../../../knf/patch/catalog.js'
import { cmd, row, short, span } from '../../fabric/elements.js'
import { openCommands } from '../../fabric/menu.js'
import { symbol } from '../../fabric/symbols.js'
import { contactInputChoice, exchangeChoice } from '../../model/choices.js'
import { contact } from '../../model/contact.js'
import { audibleItem } from '../../workspace/audition.js'
import { contactTargets, editor, get, param, part, playsContacts } from '../../workspace/context.js'
import { choice } from '../../workspace/controls.js'
import { moduleMenu } from '../../workspace/module_items.js'
import { editInput } from '../../workspace/navigation.js'
import { contactRhythm } from './rhythm.js'

const connected = (source, take) => source.id === take.triggerFrom && playsContacts(take)

function connect(name, take, source) {
  const make = () => contactInputChoice(editor.session, take, source)
  const item = audibleItem(name, make, () => editInput(take.id))
  if (source !== 'new' && connected(source, take)) item.current = true
  if (editor.session.local && take.triggerFrom && take.triggerFrom !== source.id)
    item.hint = 'Both strokes'
  return item
}

function inputs(take) {
  const owner = part(take.id)
  const items = contact.senders(owner).map((source) => connect(source.name, take, source))
  const from = get(take.triggerFrom)
  if (from && from.kind !== 'contact') {
    items.unshift(
      audibleItem(
        'Restore Contact',
        () => exchangeChoice(editor.session, from, 'contact'),
        () => editInput(take.id)
      )
    )
  }
  if (owner.sources.length < limits.chain) items.push(connect('+ Contact', take, 'new'))
  if (from)
    items.push(cmd('Disconnect', () => contactInputChoice(editor.session, take, null).commit()))
  if (!items.length) items.push({ name: 'No Contact in this part', disabled: true })
  return items
}

function outputs(source) {
  return contact
    .receivers(part(source.id))
    .map((take) =>
      connected(source, take)
        ? { ...cmd(take.name, () => editInput(take.id)), current: true }
        : connect(take.name, take, source)
    )
}

export function launchControl(take) {
  return choice(take, 'gate', {
    arrows: false,
    pick: (value, button) => {
      // keep the current sound playing until there is a trigger to listen to.
      if (value === contactLaunch && !take.triggerFrom)
        return openCommands(button, 'Contacts', inputs(take))
      param(take, 'gate').set(value)
    }
  })
}

export function contactInput(take) {
  const source = get(take.triggerFrom)
  const active = source?.kind === 'contact'
  const label = active ? source.name : source ? 'Parked' : '+ Contact'
  const pick = moduleMenu(
    'Contacts for ' + take.name,
    () => inputs(take),
    span('source-name', label),
    'key trigger-source'
  )
  pick.append(symbol('down'))
  const link = row('grain-trigger contact-input', pick)
  if (!active) {
    link.append(span('pair-name', 'No trigger'))
    return link
  }
  const edit = short(
    'Edit ' + source.name + ' and ' + take.name + ' together',
    '↗',
    () => editInput(take.id),
    'flat'
  )
  link.append(contactRhythm(source, take), edit)
  return link
}

export function contactOutput(source) {
  const targets = contactTargets(source)
  if (!targets.length) return
  const first = targets[0]
  if (targets.length === 1)
    return short(
      'Edit ' + source.name + ' and ' + first.name + ' together',
      'Grains → ' + first.name,
      () => editInput(first.id),
      'key grain-output'
    )
  return moduleMenu(
    'Trigger grains',
    () => outputs(source),
    'Grains → ' + targets.length,
    'key grain-output'
  )
}

export function contactActions(m) {
  if (m.kind === 'take')
    return [cmd('Trigger from Contact', (anchor) => openCommands(anchor, 'Contacts', inputs(m)))]
  if (!contact.receivers(part(m.id)).length) return []
  return [cmd('Trigger grains', (anchor) => openCommands(anchor, 'Samples', outputs(m)))]
}
