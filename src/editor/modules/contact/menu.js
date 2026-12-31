import { limits, contactPoint } from '../../../knf/patch/catalog.js'
import { cmd, head } from '../../fabric/elements.js'
import { openCommands } from '../../fabric/menu.js'
import { drawingCommand } from '../../library/browser.js'
import { bounceRoom } from '../../model/contact_bounce.js'
import { contactTiming } from '../../model/contact_edit.js'
import { editor } from '../../workspace/context.js'
import { dialog } from '../../workspace/messages.js'
import { editTiming } from '../../workspace/strike_timing.js'
import { listen } from '../../workspace/listening.js'
import { bounceContacts } from './bounce.js'
import { clipboardItems } from './clipboard.js'
import { editSteps } from './steps.js'
import {
  add,
  followTiming,
  invert,
  name,
  points,
  raking,
  remove,
  rename,
  select,
  selected
} from './state.js'

export const timingName = (m) => (raking(m) ? 'Spacing' : 'Timing')

export function timingAction(m) {
  const indices = selected(m)
  const timing = contactTiming(editor.session, m, indices)
  if (!timing) return
  const title = timingName(m)
  const count = indices.length === 1 ? points(m).length : indices.length
  const open = () =>
    dialog(title, head('', title + ' · ' + count + ' contacts'), editTiming(timing))
  return cmd(title + '…', open)
}

export function contactMenu(m, receiver, i, lane, pos, at) {
  const rake = raking(m)
  const spot =
    at >= 0 && at <= (rake ? 100 : contactPoint.at.max) ? Math.round(at * 100) / 100 : null
  if (!selected(m).includes(i)) select(m, i)
  const n = selected(m).length
  const count = points(m).length
  const commands = [
    n > 1 ? cmd('Only ' + name(m, i), () => select(m, i)) : cmd('Rename…', () => rename(m)),
    cmd(n > 1 ? 'Listen to selection' : 'Listen to this contact', () =>
      listen(receiver.id, 'contact')
    )
  ]
  if (n === 1) commands.push(...editSteps(m, i))
  const timing = timingAction(m)
  if (timing) commands.push(timing)
  commands.push(...clipboardItems(m, spot), drawingCommand(m))
  if (count < limits.contacts) {
    if (spot != null) {
      const where = spot + (rake ? '%' : ' ms')
      commands.push(cmd('Tap at ' + where, () => add(m, 'tap', spot)))
      if (receiver === m) commands.push(cmd('Band at ' + where, () => add(m, 'band', spot)))
    }
    if (count + n <= limits.contacts) commands.push(cmd('Duplicate', () => add(m, 'copy')))
    if (!rake && bounceRoom(points(m), selected(m)).available)
      commands.push(cmd('Bounce…', () => bounceContacts(m)))
  }
  if (rake && selected(m).some((j) => points(m)[j].place))
    commands.push(cmd('Use timed spacing', () => followTiming(m)))
  if (receiver === m) commands.push(cmd('Flip polarity', () => invert(m)))
  if (n < count) commands.push(cmd('Remove', () => remove(m)))
  return openCommands(lane, n > 1 ? n + ' contacts' : name(m, i), commands, pos)
}
