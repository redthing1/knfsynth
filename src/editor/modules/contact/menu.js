import { limits, contactPoint } from '../../../knf/patch/catalog.js'
import { cmd } from '../../fabric/elements.js'
import { openCommands } from '../../fabric/menu.js'
import { bounceRoom } from '../../model/contact_bounce.js'
import { listen } from '../../workspace/listening.js'
import { bounceContacts } from './bounce.js'
import { clipboardItems } from './clipboard.js'
import { add, invert, name, points, remove, rename, select, selected } from './state.js'

export function contactMenu(m, receiver, i, lane, pos, at) {
  const time = at >= 0 && at <= contactPoint.at.max ? Math.round(at * 100) / 100 : null
  if (!selected(m).includes(i)) select(m, i)
  const n = selected(m).length
  const count = points(m).length
  const commands = [
    n > 1 ? cmd('Only ' + name(m, i), () => select(m, i)) : cmd('Rename…', () => rename(m)),
    cmd(n > 1 ? 'Listen to selection' : 'Listen to this contact', () =>
      listen(receiver.id, 'contact')
    )
  ]
  commands.push(...clipboardItems(m, time))
  if (count < limits.contacts) {
    if (time != null) {
      commands.push(
        cmd('Tap at ' + time + ' ms', () => add(m, 'tap', time)),
        cmd('Band at ' + time + ' ms', () => add(m, 'band', time))
      )
    }
    if (count + n <= limits.contacts) commands.push(cmd('Duplicate', () => add(m, 'copy')))
    if (bounceRoom(points(m), selected(m)).available)
      commands.push(cmd('Bounce…', () => bounceContacts(m)))
  }
  commands.push(cmd('Flip polarity', () => invert(m)))
  if (n < count) commands.push(cmd('Remove', () => remove(m)))
  return openCommands(lane, n > 1 ? n + ' contacts' : name(m, i), commands, pos)
}
