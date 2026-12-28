import { pressed, $, $$ } from '../fabric/elements.js'
import { chain } from '../model/chain.js'
import { audioTypes } from '../model/patch.js'
import { part, editor, get } from './context.js'
import { trackSurface } from './resize.js'
import { into, editorRegion } from './scroll.js'

function toggleMap(value) {
  const work = $('#work')
  const open = value ?? !work.classList.contains('show-map')
  work.classList.toggle('show-map', open)
  pressed($('#show-map'), open)
  if (open) {
    revealPart()
    if (editor.session.kit) into($('.pad[data-pad="' + editor.session.pad + '"]'), $('.pads'))
  }
}

function visibleEditor(id) {
  const b = part(id)
  return $('#editors').dataset.layout === 'Time' && b && !$('#editors [data-module="' + id + '"]')
    ? b.amp.id
    : id
}

function selected() {
  const { view: v, session: s } = editor
  if (!v) return
  const focus = get(v.focus)
  const audio = audioTypes.has(focus?.kind)
  v.part = audio ? part(v.focus)?.id || 'bus' : ''
  if (audio) s.rememberEditor(v.focus)
  const shown = visibleEditor(v.focus)
  const through = focus && chain.isInsert(focus) ? chain.locate(s.p, focus).through : []
  for (const row of $$('.return-strip')) {
    const current = through.some(({ lane }) => lane.id === row.dataset.lane)
    row.classList.toggle('current', current)
    if (current) into(row, row.closest('.returns'))
  }
  for (const n of $$('[data-keep]')) pressed(n, v.kept.includes(n.dataset.keep))
  for (const n of $$('[data-jump]')) {
    pressed(n, n.dataset.jump === v.focus)
    n.classList.toggle('pinned', v.kept.includes(n.dataset.jump))
    n.classList.toggle(
      'upstream',
      through.some(({ stage }) => stage.id === n.dataset.jump)
    )
  }
  for (const n of $$('[data-module]')) n.classList.toggle('current', n.dataset.module === shown)
  for (const n of $$('[data-part]')) {
    const current = n.dataset.part === v.part
    n.classList.toggle('current', current)
    $('.part-name', n).setAttribute('aria-current', current)
  }
  into($('#context [data-jump="' + v.focus + '"]'), $('#context .desk-chain'))
  trackSurface()
}

function revealPart() {
  into($('.map-parts [data-part="' + editor.view.part + '"]'), $('.map-parts'))
}

function reveal(id, overview = false) {
  const n = $('[data-module="' + visibleEditor(id) + '"]')
  const region = n?.closest('.motions') || editorRegion(n)
  if (!overview || region !== $('#editors')) into(n, region)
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
