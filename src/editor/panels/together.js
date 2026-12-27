import { defs } from '../../knf/patch/catalog.js'
import { span, row, div, pressed, $, $$, short } from '../fabric/elements.js'
import { targetTypes } from '../model/patch.js'
import { fullEditor } from '../modules/panel.js'
import { deskSpace, sizeBoard } from '../workspace/board.js'
import { part, get, editor } from '../workspace/context.js'
import { toggleMap, reveal, revealPart } from '../workspace/focus.js'
import { live } from '../workspace/live.js'
import { open } from '../workspace/navigation.js'

// A temporary group of full editors shares the controls on the strip or
// the destinations of a gesture. The regular Desk and its pins stay put.
function available(paths) {
  const ids = new Set(),
    fields = new Set()
  for (const path of paths) {
    const [id, key] = path.split('.')
    const m = get(id),
      b = part(id)
    if (!m || !targetTypes.has(m.kind) || !defs[m.kind][key] || (b && b.pad !== editor.session.pad))
      continue
    fields.add(path)
    ids.add(id)
  }
  return { ids: [...ids], fields }
}

function button(title, paths) {
  const { ids, fields } = available(paths)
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
        if (same() && !editor.view.bankId) {
          back()
          return
        }
        const { view: v } = editor
        if (!v.together && !v.bankId) v.scroll[editor.layout] = $('#editors').scrollTop
        const editors = $('#editors')
        const previous = v.together?.previous || {
          focus: v.focus,
          part: v.part,
          width: editors.clientWidth,
          height: editors.clientHeight
        }
        v.together = { title, previous, paths: [...paths], ids, fields }
        v.bankId = null
        v.scroll.Together = 0
        if (!ids.includes(v.focus)) v.focus = ids[0]
        v.part = part(v.focus)?.id || 'bus'
        toggleMap(false)
        editor.redraw.editors()
      },
      'key together-button'
    ),
    (n) => pressed(n, same() && !editor.view.bankId)
  )
}

function refreshGroup(allowed) {
  const { view: v } = editor,
    a = v.together
  if (!a) return
  const current = available(a.paths)
  if (!current.ids.length || !allowed.has(v.focus) || !current.ids.includes(v.focus)) {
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
  v.bankId = null
  v.focus = focus
  v.part = part
  editor.redraw.editors()
  const editors = $('#editors')
  if (editors.clientWidth !== width || editors.clientHeight !== height) reveal(v.focus)
  revealPart()
}

function header(region) {
  const group = editor.view.together
  const strip = row('desk-chain')
  for (const id of group.ids) {
    const name = (part(id)?.name || 'Shared') + ' · ' + get(id).name
    const b = short('Show ' + name, name, () => open(id), 'node-button')
    b.dataset.jump = id
    strip.append(b)
  }
  region.append(
    short('Back to ' + editor.layout, '‹ ' + editor.layout, back),
    span('desk-owner', group.title),
    strip
  )
}

function board() {
  const group = editor.view.together
  const n = div('board together')
  for (const id of group.ids) {
    n.append(fullEditor(get(id)))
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
