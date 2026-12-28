import { inputPorts } from './ports.js'
import { div, el, gap, head, row, short, span, textButton } from '../fabric/elements.js'
import { groups } from '../model/groups.js'
import { unique } from '../model/patch.js'
import { editor, partName } from './context.js'
import { dialog, say } from './messages.js'
import { open } from './navigation.js'

export function editGroup(lane = null, selection = [], copies = [], part = null) {
  const s = editor.session
  const p = s.p
  const owner = lane ? groups.parent(p, lane) : part || p
  const sources = owner !== p
  const candidates = inputPorts(owner)
  const chosen = new Set(
    candidates.filter((port) =>
      lane ? port.output === lane.id : !port.band && selection.includes(port.node)
    )
  )
  const sent = lane ? groups.senders(owner, lane) : copies
  const sending = new Set(candidates.filter((port) => sent.includes(port.node)))
  const existing = groups.lanes(owner).filter((a) => a !== lane)
  const title = sources
    ? lane
      ? 'Edit source inputs'
      : 'Group sources'
    : lane
      ? 'Edit group'
      : 'New group'
  const name = el('input', '')
  name.setAttribute('aria-label', 'Group name')
  name.maxLength = 22
  name.spellcheck = false
  name.value =
    lane?.name || unique(existing, (sources ? 'Path ' : 'Group ') + (existing.length + 1))

  const list = div('group-members')
  const submit = textButton(lane ? 'Apply' : 'Create')
  submit.type = 'submit'
  const count = span('straight')
  const rows = []
  const update = () => {
    for (const { port, route, send, current, hint } of rows) {
      const output = chosen.has(port)
      const copy = sending.has(port)
      route.setAttribute('aria-pressed', output)
      send?.setAttribute('aria-pressed', copy)
      const before = current?.name || 'Direct'
      const next = output ? name.value.trim() : lane && current === lane ? 'Direct' : before
      hint.textContent = next && next !== before ? before + ' → ' + next : before
    }
    const total = chosen.size + sending.size
    count.textContent = total + (sources ? ' input' : ' part') + (total === 1 ? '' : 's')
    submit.disabled = (!lane && !total) || !name.value.trim()
  }

  for (const port of candidates) {
    const label = sources ? port.name : partName(port.node)
    const toggle = (selected, other) => {
      other.delete(port)
      if (selected.has(port)) selected.delete(port)
      else selected.add(port)
      update()
    }
    const route = short('Route ' + label, sources ? 'Include' : 'Output', () =>
      toggle(chosen, sending)
    )
    const send = sources ? null : short('Send ' + label, 'Send', () => toggle(sending, chosen))
    route.title = 'Move the main output here'
    if (send) send.title = 'Send a copy and keep the main output'
    const current = groups.destination(owner, port)
    const hint = span('straight')
    const labelText = span('member-name', label)
    labelText.title = label
    list.append(row('group-member', labelText, gap(), hint, route, send))
    rows.push({ port, current, route, send, hint })
  }
  name.addEventListener('input', update)
  update()
  const cancel = textButton('Cancel', () => panel.close(), 'flat')
  const selectAll =
    candidates.length > 5 &&
    textButton(
      sources ? 'All sources' : 'All outputs',
      () => {
        sending.clear()
        for (const b of candidates) chosen.add(b)
        update()
      },
      'flat'
    )
  const clear =
    candidates.length > 5 &&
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
      const inputs = [...chosen].filter((c) => !c.band).map((c) => c.node)
      const bands = [...chosen].filter((c) => c.band).map((c) => c.node)
      const sends = [...sending].map((c) => c.node)
      const updated = s.edit(title, (p) => {
        if (!lane) return groups.add(p, inputs, label, sends, owner, bands)
        lane.name = label
        groups.setMembers(p, lane, inputs, sends, bands)
        return lane
      })
      open(updated.id)
    } catch (error) {
      say(error.message)
    }
  }
}
