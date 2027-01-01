import { shapes } from '../../../knf/patch/catalog.js'
import { audioTypes } from '../../model/patch.js'
import { editor, get, part } from '../context.js'

function exists(id) {
  const owner = part(id)
  return audioTypes.has(get(id)?.kind) && (!owner || owner.pad === editor.session.pad)
}

// Prefer the editor that was just behind a removed module, then its
// nearest surviving neighbour. A stale selection never crosses pads.
function replacement(view, session) {
  const { slots, visits } = view.desk.current
  const last = visits.findLast(({ to }) => to === view.focus)
  if (last && exists(last.from)) return last.from
  const at = slots.indexOf(view.focus)
  if (at >= 0) {
    for (let i = 1; i < slots.length; i++) {
      if (exists(slots[at + i])) return slots[at + i]
      if (exists(slots[at - i])) return slots[at - i]
    }
  }
  return session.editorFor()
}

// A modulation editor has no audio outlet. Keep its receivers in view.
function receivingPart({ together, part: current }, session) {
  const owners = together.ids
    .filter((id) => audioTypes.has(get(id)?.kind))
    .map((id) => part(id)?.id || 'bus')
    .filter((id) => id === 'bus' || get(id).pad === session.pad)
  if (owners.includes(current)) return current
  return owners[0] ?? session.recentPart.id
}

export function selectEditor(id) {
  const { view, session } = editor
  const panel = session.panelId(id)
  view.focus = id
  if (view.together && !audioTypes.has(get(panel)?.kind)) {
    view.part = receivingPart(view, session)
    return
  }
  view.part = part(panel)?.id || 'bus'
  session.rememberEditor(panel)
  if (!view.together && !view.drawingId && view.desk.current.slots.includes(panel))
    view.desk.select(panel)
}

export function prepareSelection() {
  const { session, view } = editor
  if (!view.together && !exists(session.panelId(view.focus)))
    view.focus = replacement(view, session)
  if (view.drawingId !== view.focus || !shapes[get(view.focus)?.kind]?.editor) view.drawingId = null

  selectEditor(view.focus)
  if (view.together) return
  const { desk } = view
  const current = desk.owner === 'bus' || session.group.some((part) => part.id === desk.owner)
  desk.enter(session, view.part, current ? session.panelId(view.focus) : undefined)
  desk.kept = desk.kept.filter(exists)
}
