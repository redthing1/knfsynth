import { div, el, gap, head, row, short, span, textButton } from '../fabric/elements.js'
import { groups } from '../model/groups.js'
import { unique } from '../model/patch.js'
import { editor, partName } from './context.js'
import { dialog, say } from './messages.js'
import { open } from './navigation.js'

export function editGroup(lane = null, selection = [], copies = []) {
  const s = editor.session
  const p = s.p
  const chosen = new Set(lane ? groups.members(p, lane) : selection)
  const sending = new Set(lane ? groups.senders(p, lane) : copies)
  const existing = groups.lanes(p).filter((a) => a !== lane)
  const title = lane ? 'Edit group' : 'New group'
  const name = el('input', '')
  name.setAttribute('aria-label', 'Group name')
  name.maxLength = 22
  name.spellcheck = false
  name.value = lane?.name || unique(existing, 'Group ' + (existing.length + 1))

  const list = div('group-members')
  const submit = textButton(lane ? 'Apply' : 'Create')
  submit.type = 'submit'
  const count = span('straight')
  const rows = []
  const update = () => {
    for (const { part, route, send, current, hint } of rows) {
      const output = chosen.has(part)
      const copy = sending.has(part)
      route.setAttribute('aria-pressed', output)
      send.setAttribute('aria-pressed', copy)
      const before = current?.name || 'Direct'
      const next = output ? name.value.trim() : lane && current === lane ? 'Direct' : before
      hint.textContent = next && next !== before ? before + ' → ' + next : before
    }
    const total = chosen.size + sending.size
    count.textContent = total + (total === 1 ? ' part' : ' parts')
    submit.disabled = (!lane && !total) || !name.value.trim()
  }

  for (const part of p.parts) {
    const label = partName(part)
    const toggle = (selected, other) => {
      other.delete(part)
      if (selected.has(part)) selected.delete(part)
      else selected.add(part)
      update()
    }
    const route = short('Route ' + label, 'Output', () => toggle(chosen, sending))
    const send = short('Send ' + label, 'Send', () => toggle(sending, chosen))
    route.title = 'Move the main output here'
    send.title = 'Send a copy and keep the main output'
    const current = groups.destination(p, part)
    const hint = span('straight')
    const labelText = span('member-name', label)
    labelText.title = label
    list.append(row('group-member', labelText, gap(), hint, route, send))
    rows.push({ part, current, route, send, hint })
  }
  name.addEventListener('input', update)
  update()
  const cancel = textButton('Cancel', () => panel.close(), 'flat')
  const selectAll =
    p.parts.length > 5 &&
    textButton(
      'All outputs',
      () => {
        sending.clear()
        for (const b of p.parts) chosen.add(b)
        update()
      },
      'flat'
    )
  const clear =
    p.parts.length > 5 &&
    textButton(
      'None',
      () => {
        sending.clear()
        chosen.clear()
        update()
      },
      'flat'
    )
  const form = el(
    'form',
    'group-picker',
    head('', s.local ? title + ' · both strokes' : title, name),
    list,
    row('group-footer', count, selectAll, clear, gap(), cancel, submit)
  )
  const panel = dialog(title, form)
  name.select()
  form.onsubmit = (e) => {
    e.preventDefault()
    if (submit.disabled) return
    panel.close()
    const label = unique(existing, name.value.trim())
    try {
      const updated = s.edit(title, (p) => {
        if (!lane) return groups.add(p, [...chosen], label, [...sending])
        lane.name = label
        groups.setMembers(p, lane, [...chosen], [...sending])
        return lane
      })
      open(updated.id)
    } catch (error) {
      say(error.message)
    }
  }
}
