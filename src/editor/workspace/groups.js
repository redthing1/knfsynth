import {
  button,
  cmd,
  div,
  el,
  gap,
  head,
  pressed,
  row,
  short,
  span,
  textButton
} from '../fabric/elements.js'
import { openCommands } from '../fabric/menu.js'
import { groups } from '../model/groups.js'
import { unique } from '../model/patch.js'
import { editor, get } from './context.js'
import { dialog, say } from './messages.js'
import { open } from './navigation.js'

function partName(b) {
  return b.pad ? get(b.pad).name + ' · ' + b.name : b.name
}

function shortName(b) {
  if (!b.pad) return b.name
  const layers = editor.session.p.parts.filter((part) => part.pad === b.pad)
  return layers.length === 1 ? get(b.pad).name : b.name
}

function sourceName(list) {
  if (!list.length) return 'No input'
  const names = list.map(shortName)
  const summary = names.join(' + ')
  return names.length === 1 || summary.length <= 20 ? summary : names[0] + ' +' + (list.length - 1)
}

function editGroup(lane = null, selection = []) {
  const s = editor.session
  const p = s.p
  const chosen = new Set(lane ? groups.members(p, lane) : selection)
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
    for (const { part, toggle, current, hint } of rows) {
      const included = chosen.has(part)
      pressed(toggle, included)
      const before = current?.name || 'Direct'
      const next = included ? name.value.trim() : lane && current === lane ? 'Direct' : before
      hint.textContent = next && next !== before ? before + ' → ' + next : before
    }
    count.textContent = chosen.size + (chosen.size === 1 ? ' part' : ' parts')
    submit.disabled = (!lane && !chosen.size) || !name.value.trim()
  }
  for (const b of p.parts) {
    const toggle = button('Route ' + partName(b), {
      style: 'flat group-member',
      icon: 'check',
      text: '',
      action: () => {
        if (chosen.has(b)) chosen.delete(b)
        else chosen.add(b)
        update()
      }
    })
    const current = groups.destination(p, b)
    const hint = span('straight')
    toggle.append(span('member-name', partName(b)), gap(), hint)
    list.append(toggle)
    rows.push({ part: b, current, toggle, hint })
  }
  name.addEventListener('input', update)
  update()
  const cancel = textButton('Cancel', () => panel.close(), 'flat')
  const selectAll =
    p.parts.length > 5 &&
    textButton(
      'All',
      () => {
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
        chosen.clear()
        update()
      },
      'flat'
    )
  const form = el(
    'form',
    'group-picker',
    head('', title, name),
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
        if (!lane) return groups.add(p, [...chosen], label)
        lane.name = label
        groups.setMembers(p, lane, [...chosen])
        return lane
      })
      open(updated.id)
    } catch (error) {
      say(error.message)
    }
  }
}

function outputAction(parts) {
  const s = editor.session
  const targets = new Set(parts.map((b) => groups.destination(s.p, b)))
  const current = targets.size > 1 ? 'Mixed' : [...targets][0]?.name || 'Direct'
  return cmd('Output · ' + current, (anchor) => {
    const items = [undefined, ...groups.lanes(s.p)].map((lane) => {
      const target = lane?.name || 'Direct'
      const same = targets.size === 1 && targets.has(lane)
      return cmd(
        target,
        () => {
          if (!same) s.edit('Route to ' + target, (p) => groups.assign(p, parts, lane))
          if (lane) open(lane.fx[0]?.id || lane.id)
        },
        same ? 'check' : ''
      )
    })
    if (groups.canAdd(s.p)) items.push(cmd('New group…', () => editGroup(null, parts)))
    openCommands(anchor, 'Output', items)
  })
}

function groupInput(lane) {
  const members = groups.members(editor.session.p, lane)
  const edit = short(
    'Inputs to ' + lane.name,
    sourceName(members),
    () => editGroup(lane),
    'group-input'
  )
  edit.title = members.map(partName).join(' + ') || 'Choose parts'
  return edit
}

function directInputs() {
  const parts = groups.members(editor.session.p)
  if (!parts.length) return null
  return row(
    'return-strip direct-parts',
    span('straight', 'Direct'),
    parts.map((b) =>
      short(
        'Open ' + partName(b),
        shortName(b),
        () => open(editor.session.editorFor(b)),
        'node-button'
      )
    )
  )
}

export { editGroup, outputAction, groupInput, directInputs }
