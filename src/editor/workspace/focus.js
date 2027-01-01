import { pressed, $, $$ } from '../fabric/elements.js'
import { chain } from '../model/chain.js'
import { groups } from '../model/groups.js'
import { part, editor, get, selectedPort } from './context.js'
import { trackSurface } from './resize.js'
import { into, editorRegion, showEditor } from './scroll.js'

// The patch is already the undo key. Keep the view alongside it only
// while that history entry exists, with no module or DOM references.
const bookmarks = new WeakMap()

export function markFocus(patch, returnFrom) {
  const { session: s, view: v } = editor
  if (!patch || !v.focus || v.together) return
  bookmarks.set(patch, {
    focus: v.focus,
    pad: s.pad,
    drawing: v.drawingId,
    scroll: v.drawingId ? $('#editors').scrollTop : 0,
    returnFrom
  })
}

export function restoreFocus(previous) {
  const { session: s, view: v } = editor
  const mark = bookmarks.get(s.p)
  if (!mark || mark.pad !== s.pad || v.together || !get(mark.focus)) return
  // Follow a disappearing editor back to its origin. Redo can take us
  // forward again, unless the player has moved on to a different module.
  if (get(v.focus) && mark.returnFrom !== v.focus) return
  markFocus(previous, mark.focus)
  v.focus = mark.focus
  v.drawingId = mark.drawing
  if (mark.drawing) v.scroll.Drawing = mark.scroll
}

function toggleMap(value) {
  const work = $('#work')
  const open = value ?? !work.classList.contains('show-map')
  work.classList.toggle('show-map', open)
  pressed($('#show-map'), open)
  if (open) {
    const pad = $('.pad[data-pad="' + editor.session.pad + '"]')
    $('#map .pad-bank')?.fit()
    revealPart()
    if (pad) into(pad, $('.pads'))
    into($('#map [data-selected]'), $('.path-scroll'))
  }
}

function visibleEditor(target) {
  const id = editor.session.panelId(target)
  const b = part(id)
  return $('#editors').dataset.layout === 'Time' && b && !$('#editors [data-module="' + id + '"]')
    ? b.amp.id
    : id
}

function selected(heldPaths) {
  const { view: v, session: s } = editor
  if (!v) return
  // a send or lane owns focus inside its mixer. keep that exact row
  // visible when the number of desk columns changes.
  const id = s.panelId(v.focus)
  const focus = get(id)
  editor.redraw.path()
  const shown = visibleEditor(id)
  const through = focus && chain.isInsert(focus) ? chain.locate(s.p, focus).through : []
  // A processor can feed more than one open mixer. Mark its branch in each.
  const outlet = selectedPort(focus)
  const input = part(id)
  const lane = input?.sources.includes(focus) && groups.destination(input, focus, outlet)
  const branches = new Set(through.map((step) => step.lane.id))
  if (lane) branches.add(lane.id)
  for (const row of $$('.return-strip[data-lane], .feed-strip')) {
    const current =
      row.dataset.feed === v.focus || row.dataset.lane === v.focus || branches.has(row.dataset.lane)
    row.classList.toggle('current', current)
    if (current) {
      // the lane header may be far above the control under the pointer.
      const paths = row.closest('[data-paths]')
      if (paths !== heldPaths) into(row, paths)
    }
  }
  for (const n of $$('[data-keep]')) pressed(n, v.desk.kept.includes(n.dataset.keep))
  for (const n of $$('[data-jump]')) {
    pressed(n, n.dataset.jump === id && (!n.dataset.outlet || n.dataset.outlet === outlet))
    n.classList.toggle('pinned', v.desk.kept.includes(n.dataset.jump))
    n.classList.toggle(
      'upstream',
      through.some(({ stage }) => stage.id === n.dataset.jump)
    )
  }
  for (const n of $$('[data-module]')) n.classList.toggle('current', n.dataset.module === shown)
  for (const n of $$('#map [data-part]')) {
    const current = n.dataset.part === v.part
    n.classList.toggle('current', current)
    $('.part-name', n).setAttribute('aria-current', current)
  }
  trackSurface()
}

function revealPart() {
  into($('.map-parts [data-part="' + editor.view.part + '"]'), $('.map-parts'))
}

function reveal(id, overview = false) {
  const n = $('[data-module="' + visibleEditor(id) + '"]')
  const region = n?.closest('.motions') || editorRegion(n)
  if (!overview || region !== $('#editors')) showEditor(n, region)
  if (editor.layout === 'Ranges') showZone(editor.view.part)
  if (id === editor.session.panelId(editor.view.focus)) editor.redraw.path(true)
  if (n && n.closest('#editors') && !editor.view.drawingId)
    editor.view.scroll[$('#editors').dataset.layout] = $('#editors').scrollTop
  if (editor.view.together) into($('#context [data-jump="' + id + '"]'), $('#context .desk-chain'))
  revealPart()
  trackSurface()
}

function showZone(id) {
  const region = $('.zone-list')
  if (!region) return
  for (const n of $$('[data-zone]', region)) {
    const hit = n.dataset.zone === id
    n.classList.toggle('current', hit)
    if (hit) {
      const a = n.getBoundingClientRect(),
        r = region.getBoundingClientRect()
      const header = $('.zone-axis', region).offsetHeight
      if (a.bottom > r.bottom) region.scrollTop += a.bottom - r.bottom
      if (a.top < r.top + header) region.scrollTop -= r.top + header - a.top
    }
  }
}

export { toggleMap, visibleEditor, selected, revealPart, reveal, showZone }
