import { div, $, mark } from '../fabric/elements.js'
import { captureDrag } from '../fabric/input.js'
import { clamp } from '../model/patch.js'
import { editor } from './context.js'
import { refresh } from './live.js'
import { editorRegion, into, showEditor } from './scroll.js'

// CSS places both editors in the same grid cell on a phone.
const singlePane = () => getComputedStyle($('#dock')).display === 'contents'

// reserve one usable row. measuring both regions together makes the answer
// independent of whether the panel is already folded or manually resized.
function dockSpace() {
  const lower = $('#lower')
  const editors = $('#editors')
  const min = parseFloat(getComputedStyle(lower).getPropertyValue('--min-lower'))
  const surface = $('.board', editors) || editors
  const row = parseFloat(getComputedStyle(surface).getPropertyValue('--one-editor'))
  const gap = parseFloat(getComputedStyle($('#dock')).rowGap)
  const space = editors.offsetHeight + (lower.hidden ? -gap : lower.offsetHeight)
  // an explicit expansion can borrow the row. leave its heading in reach.
  const layout = lower.firstElementChild?.dockLayout?.(min, gap)
  const limit = Math.min(space - 52, innerHeight * 0.58, layout?.height ?? Infinity)
  const max = Math.max(min, Math.floor(limit))
  return { min, max, compact: space < min + row, columns: layout?.columns }
}

let dockFrame
export function scheduleDockFit() {
  cancelAnimationFrame(dockFrame)
  dockFrame = requestAnimationFrame(fitDock)
}

function fitDock() {
  if (!editor.view || !$('#editors').offsetWidth) return
  const dock = $('#dock')
  let mode = 'single'
  if (singlePane()) {
    dock.style.removeProperty('--dock-columns')
  } else {
    const { min, max, compact, columns } = dockSpace()
    dock.style.setProperty('--dock-columns', columns || '')
    dock.style.setProperty('--max-lower', max + 'px')
    dock.toggleAttribute('data-fixed', min === max)
    mode = compact ? 'compact' : 'split'
  }
  if (mode === editor.dockMode) return

  const wasFolded = editor.folded
  const swap = mode === 'single' || editor.dockMode === 'single'
  editor.dockMode = mode
  editor.view.raised = mode !== 'split' && !!$('#lower [data-active], #lower :focus')
  if (swap || editor.folded !== wasFolded) editor.redraw.dock()
}

// Keep control sizes independent of the host surfaces. More room can reveal
// extra editors, but resizing never reloads a patch or touches audio state.
function separator(rail) {
  const area = rail ? '#map' : '#lower',
    prop = rail ? '--parts-size' : '--lower-size'
  const handle = mark(
    div('resize-edge ' + (rail ? 'resize-rail' : 'resize-dock')),
    rail ? 'Resize parts list' : 'Resize lower panel'
  )
  handle.setAttribute('role', 'separator')
  handle.setAttribute('aria-controls', area.slice(1))
  handle.setAttribute('aria-orientation', rail ? 'vertical' : 'horizontal')
  handle.tabIndex = 0
  const host = $('#instrument')
  const size = () => (rail ? $(area).offsetWidth : $(area).offsetHeight)
  function range() {
    if (rail) return [184, Math.min(415, Math.floor(innerWidth * 0.32))]
    const { min, max } = dockSpace()
    return [min, max]
  }
  function read() {
    const [lo, hi] = range()
    handle.setAttribute('aria-valuemin', lo)
    handle.setAttribute('aria-valuemax', hi)
    handle.setAttribute('aria-valuenow', size())
    handle.setAttribute('aria-valuetext', size() + ' px')
  }
  function set(x) {
    if (x == null) host.style.removeProperty(prop)
    else host.style.setProperty(prop, Math.round(clamp(x, ...range())) + 'px')
    read()
  }
  handle.onpointerdown = (e) => {
    if (e.button !== 0 || handle.hasAttribute('data-active')) return
    e.preventDefault()
    const p = e.pointerId,
      before = host.style.getPropertyValue(prop),
      base = size()
    const start = rail ? e.clientX : -e.clientY
    let moved = false
    captureDrag(handle, e)
    handle.dataset.active = ''
    function finish(cancel) {
      handle.onpointermove =
        handle.onpointerup =
        handle.onpointercancel =
        handle.onlostpointercapture =
          null
      window.removeEventListener('keydown', key)
      window.removeEventListener('blur', blur)
      if (handle.hasPointerCapture(p)) handle.releasePointerCapture(p)
      delete handle.dataset.active
      if (cancel && moved) {
        host.style.setProperty(prop, before)
        read()
      }
    }
    function key(e) {
      if (e.key === 'Escape') {
        e.preventDefault()
        finish(true)
      }
    }
    const blur = () => finish(true)
    window.addEventListener('keydown', key)
    window.addEventListener('blur', blur)
    handle.onpointermove = (ev) => {
      if (ev.pointerId !== p) return
      const delta = (rail ? ev.clientX : -ev.clientY) - start
      if (Math.abs(delta) > 1) moved = true
      if (moved) set(base + delta)
    }
    handle.onpointerup = (ev) => {
      if (ev.pointerId === p) finish(false)
    }
    handle.onlostpointercapture = handle.onpointercancel = blur
  }
  handle.ondblclick = () => set(null)
  handle.onfocus = read
  handle.onkeydown = (e) => {
    const d = rail ? { ArrowLeft: -1, ArrowRight: 1 } : { ArrowUp: 1, ArrowDown: -1 }
    if (e.key in d) set(size() + d[e.key] * (e.shiftKey ? 1 : 8))
    else if (e.key === 'Home' || e.key === 'Enter') set(null)
    else return
    e.preventDefault()
  }
  return handle
}
export let trackSurface

function resizeSurface(selected) {
  $('#dock').prepend(separator(false))
  if (singlePane()) editor.dockMode = 'single'
  const editors = $('#editors')
  // A saved scrollTop can put a focused module many screens away after
  // a row wraps. Remember whether the player could actually see it. A
  // deliberate scroll away from the selection cancels this preference.
  let anchor, width, height
  function track() {
    width = editors.clientWidth
    height = editors.clientHeight
    // When two views have to share one scrollbar, keep the overview
    // visible until the player scrolls down to a particular editor.
    const overview = editors.scrollTop === 0 && $('.combined-response, .zone-list', editors)
    const node = overview || $('[data-module].current', editors)
    anchor = null
    if (!node) return
    const area = editorRegion(node)
    const b = area.getBoundingClientRect(),
      r = node.getBoundingClientRect()
    const shown = Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top)
    if (shown > 0 && shown >= Math.min(b.height, r.height) * 0.5) anchor = node
  }
  editors.addEventListener(
    'scroll',
    (e) => {
      if (e.target !== editors && !e.target.matches('.zone-desk')) return
      // Some hosts clamp scroll positions before the ResizeObserver fires.
      if (width === editors.clientWidth && height === editors.clientHeight) track()
    },
    { capture: true, passive: true }
  )
  trackSurface = track
  const observe = new ResizeObserver(() => {
    scheduleDockFit()
    $('#map .pad-bank')?.fit()
    if (editor.view?.visit && !editor.view.together && !editor.view.drawingId)
      editor.redraw.context()
    const board = $('.board', editors)
    const saved = anchor
    if (board?.fit) {
      board.fit()
      selected()
      refresh()
    }
    const editing = $('.mod-mark[aria-expanded="true"]', editors)
    if (editing) {
      into(editing, editorRegion(editing))
    } else if (saved?.isConnected) {
      const node = saved,
        area = editorRegion(node),
        active = document.activeElement
      if (node.offsetHeight > area.clientHeight && node.contains(active)) into(active, area)
      else showEditor(node, area)
    }
    track()
  })
  observe.observe(editors)
}

export const resizeRail = () => separator(true)
export const resetLower = () => $('#instrument').style.removeProperty('--lower-size')

export { resizeSurface }
