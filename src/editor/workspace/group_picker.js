import { inputPorts, sendPorts } from './ports.js'
import { div, el, gap, head, row, short, span, textButton } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { groups } from '../model/groups.js'
import { unique } from '../model/patch.js'
import { editor, partName } from './context.js'
import { dialog, say } from './messages.js'
import { open } from './navigation.js'

function pickerTitle(lane, sources, returnOnly) {
  if (sources) return lane ? 'Edit source inputs' : 'Group sources'
  if (returnOnly) return lane ? 'Edit return' : 'New return'
  return lane ? 'Edit group' : 'New group'
}

function sourceChoices(b, lane, taps, selected, update) {
  const choices = div('send-ports')
  const ports = sendPorts(b).map(({ input, name }) => ({ part: b, input, name }))
  for (const item of ports) {
    const { input } = item
    const active = lane
      ? groups.feed(b, lane, input)
      : taps.some(
          (t) => t.part === b && t.input.from === input.from && t.input.outlet === input.outlet
        )
    if (active) selected.add(item)
  }

  const controls = new Map()
  function expand() {
    for (const item of ports) {
      const toggle = short('Send ' + partName(b) + ' · ' + item.name, 'Send', () => {
        if (selected.has(item)) selected.delete(item)
        else selected.add(item)
        update()
      })
      choices.append(row('group-member', span('member-name', item.name), gap(), toggle))
      controls.set(item, toggle)
    }
  }

  const show = short(
    'Sources of ' + partName(b),
    'Sources',
    () => {
      choices.hidden = !choices.hidden
      refresh()
    },
    'flat'
  )
  choices.hidden = !ports.some((port) => selected.has(port))

  function refresh() {
    // a kit can have hundreds of sources. only build controls for open rows.
    if (!choices.hidden && !controls.size) expand()
    for (const [item, button] of controls) button.setAttribute('aria-pressed', selected.has(item))
    const count = ports.filter((item) => selected.has(item)).length
    show.setAttribute('aria-expanded', !choices.hidden)
    show.replaceChildren(
      symbol(choices.hidden ? 'right' : 'down'),
      'Sources' + (count ? ' · ' + count : '')
    )
  }
  return { choices, show, refresh }
}

export function editGroup(
  lane,
  { selection = [], copies = [], part, stage, end = false, taps = [] } = {}
) {
  const s = editor.session
  const p = s.p
  const owner = lane ? groups.parent(p, lane) : part || p
  const sources = owner !== p
  const returnOnly = lane
    ? groups.later(owner, lane)
    : end || (stage && stage !== groups.mixer(owner))
  const candidates = inputPorts(owner)
  const chosen = new Set(
    candidates.filter((port) =>
      lane ? port.output === lane.id : !port.band && selection.includes(port.node)
    )
  )
  const sent = lane ? groups.senders(owner, lane) : copies
  const selected = new Set()
  const sending = new Set(candidates.filter((port) => sent.includes(port.node)))
  const existing = groups.targets(owner).filter((a) => a !== lane)
  const title = pickerTitle(lane, sources, returnOnly)
  const name = el('input', '')
  name.setAttribute('aria-label', 'Group name')
  name.maxLength = 22
  name.spellcheck = false
  name.value =
    lane?.name ||
    unique(
      existing,
      (sources ? 'Path ' : returnOnly ? 'Return ' : 'Group ') + (existing.length + 1)
    )

  const list = div('group-members')
  const submit = textButton(lane ? 'Apply' : 'Create')
  submit.type = 'submit'
  const count = span('straight')
  const rows = []
  const update = () => {
    for (const { port, route, send, current, hint, detail } of rows) {
      detail?.refresh()
      const output = chosen.has(port)
      const copy = sending.has(port)
      route?.setAttribute('aria-pressed', output)
      send?.setAttribute('aria-pressed', copy)
      const before = current?.name || 'Direct'
      const next = output ? name.value.trim() : lane && current === lane ? 'Direct' : before
      hint.textContent = next && next !== before ? before + ' → ' + next : before
    }
    const total = chosen.size + sending.size + selected.size
    count.textContent = total + ' input' + (total === 1 ? '' : 's')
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
    const route = returnOnly
      ? null
      : short('Route ' + label, sources ? 'Include' : 'Output', () => toggle(chosen, sending))
    const send = sources ? null : short('Send ' + label, 'Send', () => toggle(sending, chosen))
    if (route) route.title = 'Move the main output here'
    if (send) send.title = 'Send a copy and keep the main output'
    const current = groups.destination(owner, port)
    const hint = span('straight')
    const labelText = span('member-name', label)
    labelText.title = label
    const detail = sources ? null : sourceChoices(port.node, lane, taps, selected, update)
    list.append(
      row('group-member', labelText, gap(), !returnOnly && hint, detail?.show, route, send)
    )
    if (detail) list.append(detail.choices)
    rows.push({ port, current, route, send, hint, detail })
  }
  name.addEventListener('input', update)
  update()
  const cancel = textButton('Cancel', () => panel.close(), 'flat')
  const selectAll =
    candidates.length > 5 &&
    textButton(
      sources ? 'All sources' : returnOnly ? 'All sends' : 'All outputs',
      () => {
        sending.clear()
        const set = returnOnly ? sending : chosen
        for (const b of candidates) set.add(b)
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
        selected.clear()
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
        const target =
          lane || groups.add(p, inputs, label, { copies: sends, owner, bands, stage, end })
        if (lane) {
          lane.name = label
          groups.setMembers(p, lane, inputs, sends, bands)
        }
        if (!sources) groups.setTaps(p, target, [...selected])
        return target
      })
      open(updated.id)
    } catch (error) {
      say(error.message)
    }
  }
}
