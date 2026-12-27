import { menu } from '../fabric/controls.js'
import { row, pressed, $, icon } from '../fabric/elements.js'
import { modMenu } from '../workspace/actions.js'
import { get, tint, editor } from '../workspace/context.js'
import { source, segments } from '../workspace/controls.js'
import { refresh } from '../workspace/live.js'
import { follow, setDock } from '../workspace/navigation.js'
import { recall } from '../workspace/recall.js'
import { resetLower } from '../workspace/resize.js'
import { into } from '../workspace/scroll.js'
import { showPattern } from './pattern.js'
import { sources, motions } from './motion.js'
import { mixer, playingControls } from './performance.js'
import { repeatEditor } from './repeat.js'
import { updateStripTab, strip } from './strip.js'
import { routeTable, addLink } from './routes.js'

function peek(on) {
  const v = editor.view
  if (!on) {
    if (!v.returnTo) return
    // Releasing V during a route drag must not unmount its knob.
    if ($('#lower [data-active]')) {
      if (!v.pendingReturn)
        v.pendingReturn = requestAnimationFrame(function wait() {
          v.pendingReturn = 0
          if (v === editor.view) peek(false)
        })
      return
    }
    const previous = v.returnTo
    delete v.returnTo
    Object.assign(v, previous)
    lower()
  } else {
    if (v.pendingReturn) {
      cancelAnimationFrame(v.pendingReturn)
      v.pendingReturn = 0
    }
    const spot = editor.hover
    if (!spot || v.returnTo || !get(spot.to)) return
    v.returnTo = { aux: v.aux, fold: v.fold, follow: v.follow, linkScroll: v.linkScroll }
    follow(spot)
  }
}

function lower() {
  const s = editor.session,
    v = editor.view,
    h = $('#sources'),
    area = $('#lower')
  const names = recall.panels(s)
  if (!names.includes(v.aux)) v.aux = 'Motion'
  const n = v.aux
  const list = row(
    'source-palette',
    sources().map((m) => source(m))
  )
  const tabs = segments('Lower panel', names, n, setDock)
  const stretch = pressed(
    icon('More space for the lower panel', 'spacer', () => {
      resetLower()
      v.tall = !v.tall
      v.fold = false
      lower()
    }),
    v.tall
  )
  h.replaceChildren(
    tabs,
    list,
    menu('Add modulation source', modMenu, '+ Mod'),
    stretch,
    icon(v.fold ? 'Open lower panel' : 'Fold lower panel', v.fold ? 'up' : 'down', () => {
      v.fold = !v.fold
      lower()
    })
  )
  updateStripTab()
  $('[aria-checked="true"]', tabs)?.addEventListener('click', () => {
    if (v.fold || n === 'Routes') setDock(n)
  })
  area.dataset.panel = n
  area.classList.toggle('tall', !!v.tall)
  area.hidden = v.fold
  if (n === 'Motion') area.replaceChildren(motions())
  else if (n === 'Routes') area.replaceChildren(routeTable())
  else if (n === 'Strip') area.replaceChildren(strip())
  else if (n === 'Repeat') area.replaceChildren(repeatEditor())
  else if (n === 'Pattern') showPattern()
  else area.replaceChildren(s.kit ? mixer() : playingControls())
  if (!v.fold) {
    const routes = $('.link-list', area)
    if (routes) {
      routes.scrollTop = v.linkScroll || 0
      routes.addEventListener(
        'scroll',
        () => {
          v.linkScroll = routes.scrollTop
        },
        { passive: true }
      )
    }
    const scroll = $('.motions,.strip-rail', area)
    if (scroll) {
      scroll.scrollLeft = v.scroll[n] || 0
      scroll.onscroll = () => {
        v.scroll[n] = scroll.scrollLeft
      }
    }
    if (v.follow.from) into($('[data-source="' + v.follow.from + '"]', list), list)
  }
  refresh()
}

function dragSource(e) {
  const n = e.target.closest('[data-source]')
  if (e.button !== 0 || !n || e.altKey || e.ctrlKey || e.metaKey) return
  const from = n.dataset.source,
    id = e.pointerId,
    x = e.clientX,
    y = e.clientY,
    tag = $('#drag')
  let moving = false,
    hit
  function move(ev) {
    if (ev.pointerId !== id) return
    if (!moving && Math.hypot(ev.clientX - x, ev.clientY - y) < 5) return
    if (!moving) {
      moving = true
      tag.textContent = get(from).name
      tint(tag, get(from))
      tag.hidden = false
      $('#instrument').classList.add('assigning')
      n.setPointerCapture(id)
    }
    tag.style.left = Math.min(innerWidth - tag.offsetWidth - 2, ev.clientX + 13) + 'px'
    tag.style.top = Math.max(2, ev.clientY - 30) + 'px'
    hit?.classList.remove('drop')
    hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-target]')
    hit?.classList.add('drop')
  }
  function end(ev) {
    if (ev.pointerId && ev.pointerId !== id) return
    window.removeEventListener('pointermove', move)
    for (const k of ['pointerup', 'pointercancel', 'blur']) window.removeEventListener(k, end)
    window.removeEventListener('keydown', escape)
    if (!moving) return
    tag.hidden = true
    $('#instrument').classList.remove('assigning')
    hit?.classList.remove('drop')
    n.addEventListener('click', (event) => event.stopImmediatePropagation(), {
      once: true,
      capture: true,
      signal: AbortSignal.timeout(150)
    })
    if (hit && ev.type === 'pointerup') addLink(from, ...hit.dataset.target.split('.'))
  }
  function escape(ev) {
    if (ev.key === 'Escape') end(ev)
  }
  window.addEventListener('pointermove', move)
  for (const k of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(k, end)
  window.addEventListener('keydown', escape)
}

export { lower, dragSource, peek }
