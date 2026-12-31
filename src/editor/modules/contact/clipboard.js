import { limits } from '../../../knf/patch/catalog.js'
import { cmd } from '../../fabric/elements.js'
import { copyContacts, pasteContacts } from '../../model/contact_edit.js'
import { acceptChoice, audibleItem } from '../../workspace/audition.js'
import { clipboard, editor, strokeLabel } from '../../workspace/context.js'
import { say } from '../../workspace/messages.js'
import { applyContacts, points, raking, selected } from './state.js'

const label = (n) => (n === 1 ? 'contact' : n + ' contacts')

export function copySelection(m) {
  clipboard.contacts = copyContacts(points(m), selected(m), raking(m))
  const n = clipboard.contacts.length
  say((n === 1 ? 'Contact' : label(n)) + ' copied')
}

function choice(m, plan) {
  return { hear: plan.hear, commit: () => applyContacts(m, plan) }
}

export function pasteSelection(m) {
  const rows = clipboard.contacts
  if (rows) acceptChoice(() => choice(m, pasteContacts(editor.session, m, rows)))
}

export function clipboardItems(m, at) {
  const copy = cmd('Copy ' + label(selected(m).length), () => copySelection(m))
  const rows = clipboard.contacts
  if (!rows) return [copy]
  const s = editor.session
  const free = limits.contacts - points(m).length
  const title = 'Paste ' + label(rows.length)
  if (free < rows.length)
    return [copy, { ...cmd(title, () => pasteSelection(m)), hint: free + ' free' }]

  const suffix = s.scopeFor(m) ? ' · ' + strokeLabel(s) : ''
  const items = [copy, audibleItem(title + suffix, () => choice(m, pasteContacts(s, m, rows)))]
  if (at != null) {
    const plan = pasteContacts(s, m, rows, at)
    if (plan.shift)
      items.push(
        audibleItem('Paste at ' + +plan.start.toFixed(2) + (raking(m) ? '%' : ' ms'), () =>
          choice(m, plan)
        )
      )
  }
  return items
}
