import { pressed, $, $$ } from '../fabric/elements.js'
import { chain } from '../model/chain.js'
import { audioTypes } from '../model/patch.js'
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
    if (editor.dockMode === 'single') {
      into(pad || $('#map .map-entry.current'), $('#map'))
      return
    }
    revealPart()
    if (pad) into(pad, $('.pads'))
  }
}

function visibleEditor(target) {
  const id = editor.session.panelId(target)
  const b = part(id)
  return $('#editors').dataset.layout === 'Time' && b && !$('#editors [data-module="' + id + '"]')
    ? b.amp.id
    : id
}

function revealRoute(through, focus) {
  const { view, layout } = editor
  if (layout !== 'Desk' || !focus || !view.collapsed.size) return
  let changed = false
  for (const m of [...through.map((x) => x.stage), focus]) {
    if (m.kind !== 'parallel' || !view.collapsed.delete(m.id)) continue
    $('.nested-split[data-module="' + m.id + '"]')?.syncFold()
    changed = true
  }
  // a press can start a drag. give the control a chance to capture
  // before the mixer takes back a second row on the desk.
  if (changed) requestAnimationFrame(() => $('#editors .board')?.fit())
}

function selected(heldPaths) {
  const { view: v, session: s } = editor
  if (!v) return
  // a send or lane owns focus inside its mixer. keep that exact row
  // visible when the number of desk columns changes.
  const id = s.panelId(v.focus)
  const focus = get(id)
  const audio = audioTypes.has(focus?.kind)
  v.part = audio ? part(id)?.id || 'bus' : ''
  if (audio) s.rememberEditor(id)
  const shown = visibleEditor(id)
  const through = focus && chain.isInsert(focus) ? chain.locate(s.p, focus).through : []
  revealRoute(through, focus)
  // a lane may continue below a nested split. reveal the row containing
  // the actual processor, without scrolling first to every ancestor.
  const outlet = selectedPort(focus)
  const input = part(id)
  const lane = input?.sources.includes(focus) && groups.destination(input, focus, outlet)
  const immediate = v.focus === id && through.at(-1)?.lane.id
  for (const row of $$('.return-strip[data-lane],.direct-parts,.feed-strip')) {
    const hit =
      immediate && row.dataset.lane === immediate && row.querySelector('[data-jump="' + id + '"]')
    const direct =
      !lane &&
      row.classList.contains('direct-parts') &&
      row.querySelector('[data-jump="' + id + '"]')
    const current =
      row.dataset.feed === v.focus ||
      row.dataset.lane === (lane?.id || v.focus) ||
      !!hit ||
      !!direct
    row.classList.toggle('current', current)
    if (hit || (current && !row.classList.contains('continued'))) {
      // the lane header may be far above the control under the pointer.
      const paths = row.closest('[data-paths]')
      if (paths !== heldPaths) into(row, paths)
    }
  }
  for (const crumb of $$('.path-crumb')) {
    const onPath = crumb.dataset.lane === (lane?.id || immediate || v.focus)
    if (onPath) crumb.setAttribute('aria-current', 'step')
    else crumb.removeAttribute('aria-current')
  }
  for (const n of $$('[data-keep]')) pressed(n, v.kept.includes(n.dataset.keep))
  for (const n of $$('[data-jump]')) {
    pressed(n, n.dataset.jump === id && (!n.dataset.outlet || n.dataset.outlet === outlet))
    n.classList.toggle('pinned', v.kept.includes(n.dataset.jump))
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
  const strip = $('#context .desk-chain')
  if (strip) {
    const current =
      $(`[data-feed="${v.focus}"],[data-lane="${v.focus}"]`, strip) ||
      $('[data-jump="' + id + '"][aria-pressed="true"]', strip)
    const previous = $('[data-follow]', strip)
    if (previous) delete previous.dataset.follow
    if (current) current.dataset.follow = ''
    into(current, strip, 88)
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
