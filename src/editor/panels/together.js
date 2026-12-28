import { motionTargets } from '../../knf/patch/catalog.js'
import { sourceEditor } from './motion.js'
import { span, row, div, pressed, $, $$, short } from '../fabric/elements.js'
import { fullEditor } from '../modules/panel.js'
import { deskSpace, sizeBoard } from '../workspace/board.js'
import { part, get, editor } from '../workspace/context.js'
import { reveal, revealPart } from '../workspace/focus.js'
import { live } from '../workspace/live.js'
import { browseChain } from '../workspace/scroll.js'
import { groupTargets, openGroup, open } from '../workspace/navigation.js'

function button(title, paths) {
  const { ids, fields } = groupTargets(paths)
  if (!ids.length) return null
  const label =
    ids.length +
    (ids.length === 1 ? ' editor' : ' editors') +
    (editor.session.kit && fields.size < new Set(paths).size ? ' here' : '')
  const same = () =>
    editor.view.together?.title === title && editor.view.together.paths.join() === paths.join()
  const name =
    'Open ' +
    label +
    ' together · ' +
    title +
    (editor.session.kit ? ' · current pad and shared output' : '')
  return live(
    short(
      name,
      label,
      () => {
        if (same() && !editor.view.drawingId) {
          back()
          return
        }
        openGroup(title, paths)
      },
      'key together-button'
    ),
    (n) => pressed(n, same() && !editor.view.drawingId)
  )
}

function refreshGroup() {
  const { view: v } = editor,
    a = v.together
  if (!a) return
  const current = groupTargets(a.paths)
  if (!current.ids.includes(editor.session.panelId(v.focus))) {
    v.together = null
    return
  }
  Object.assign(a, current)
}

function back() {
  const { view: v } = editor
  if (!v.together) return
  const { focus, part, width, height } = v.together.previous
  v.together = null
  v.drawingId = null
  v.focus = focus
  v.part = part
  editor.redraw.editors()
  const editors = $('#editors')
  if (editors.clientWidth !== width || editors.clientHeight !== height) reveal(v.focus)
  revealPart()
}

function header(region) {
  const group = editor.view.together
  const strip = row('desk-items')
  for (const id of group.ids) {
    const m = get(id)
    const owner = motionTargets.includes(m.kind) ? 'Motion' : part(id)?.name || 'Shared'
    const name = owner + ' · ' + m.name
    const b = short('Show ' + name, name, () => open(id), 'node-button')
    b.dataset.jump = id
    strip.append(b)
  }
  region.append(
    short('Back to ' + editor.layout, '‹ ' + editor.layout, back),
    span('desk-owner', group.title),
    browseChain(strip)
  )
}

function board() {
  const group = editor.view.together
  const initial = !group.stacks
  group.stacks ??= new Set()
  const n = div('board together')
  for (const id of group.ids) {
    const m = get(id)
    const panel = motionTargets.includes(m.kind) ? sourceEditor(m, true) : fullEditor(m)
    if (initial && panel.showField) {
      const path = [...group.fields].find((field) => field.startsWith(id + '.'))
      if (path) panel.showField(path.split('.')[1])
    }
    n.append(panel)
  }
  for (const setting of $$('[data-knob]', n)) {
    if (group.fields.has(setting.dataset.knob)) setting.classList.add('gathered')
  }
  n.fit = () => {
    const { cols } = deskSpace(n.parentNode)
    const across = group.ids.length === 3 && n.parentNode.clientWidth >= 1038
    sizeBoard(n, across ? 3 : Math.min(cols, group.ids.length), group.ids.length)
    if (across) n.style.maxHeight = '510px'
  }
  return n
}

export const together = { button, refreshGroup, header, board, back }
