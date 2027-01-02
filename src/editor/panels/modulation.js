import { menu } from '../fabric/controls.js'
import { row, pressed, $, icon } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { isSource, spec } from '../model/patch.js'
import { modMenu } from '../workspace/actions.js'
import { get, editor } from '../workspace/context.js'
import { source, segments } from '../workspace/controls.js'
import { refresh } from '../workspace/live.js'
import { dockPosition, follow, setDock } from '../workspace/navigation.js'
import { recall } from '../workspace/recall.js'
import { resetLower, scheduleDockFit } from '../workspace/resize.js'
import { into, rememberScroll } from '../workspace/scroll.js'
import { showPattern } from './pattern.js'
import { dampingSource } from './damping.js'
import { sources } from './connection.js'
import { motions } from './motion.js'
import { mixer, playingControls } from './performance.js'
import { repeatEditor } from './repeat.js'
import { updateStripTab } from '../workspace/strip.js'
import { strip } from './strip.js'
import { routeTable } from './routes.js'
import { locateRoute } from '../workspace/route_selection.js'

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
    v.returnTo = dockPosition()
    follow(spot)
  }
}

export function refreshSources(list = $('#sources .source-palette')) {
  list.replaceChildren(...sources().map((m) => (m.id === 'damp' ? dampingSource(m) : source(m))))
}

// Tapping the active tab already returns to the editors on a phone.
function foldButton() {
  if (editor.dockMode !== 'single')
    return icon(
      editor.folded ? 'Open lower panel' : 'Fold lower panel',
      editor.folded ? 'up' : 'down',
      () => {
        editor.folded = !editor.folded
        lower()
      }
    )

  const play = $('#play')
  const kit = editor.session.kit
  const button = icon(kit ? 'Drum pads' : 'Keyboard', kit ? 'pads' : 'key', () => {
    button.setAttribute('aria-expanded', !play.classList.toggle('tucked'))
  })
  button.append(symbol('down'))
  button.setAttribute('aria-controls', 'play-input')
  button.setAttribute('aria-expanded', !play.classList.contains('tucked'))
  return button
}

function lower() {
  const s = editor.session,
    v = editor.view,
    h = $('#sources'),
    area = $('#lower')
  const names = recall.panels(s)
  if (!names.includes(v.aux)) v.aux = 'Motion'
  const n = v.aux
  if (n === 'Routes') {
    const { from, to, key } = v.follow
    if ((from && !isSource(get(from))) || (to && (!get(to) || !spec(s.p, get(to), key)?.span))) {
      // Undo can remove the source we just opened from a control.
      if (v.routeBack?.target) return v.routeBack.restore()
      v.follow = {}
    }
  }
  const list = row('source-palette')
  refreshSources(list)
  const tabs = segments('Lower panel', names, n, setDock)
  const stretch = pressed(
    icon('More space for the lower panel', 'spacer', () => {
      resetLower()
      v.tall = !v.tall
      editor.folded = false
      lower()
    }),
    v.tall
  )
  stretch.classList.add('stretch-dock')
  h.replaceChildren(
    tabs,
    list,
    menu('Add modulation source', modMenu, '+ Mod'),
    stretch,
    foldButton()
  )
  updateStripTab()
  rememberScroll(list, v.scroll, 'sources')
  $('[aria-checked="true"]', tabs)?.addEventListener('click', () => {
    // Reopening a folded panel keeps the current route and its way back.
    if (editor.folded || editor.dockMode !== 'split') {
      editor.folded = !editor.folded
      lower()
    } else if (n === 'Routes') setDock(n)
  })
  area.dataset.panel = n
  area.classList.toggle('tall', !!v.tall)
  area.hidden = editor.folded
  if (n === 'Motion') area.replaceChildren(motions())
  else if (n === 'Routes') area.replaceChildren(routeTable())
  else if (n === 'Strip') area.replaceChildren(strip())
  else if (n === 'Repeat') area.replaceChildren(repeatEditor())
  else if (n === 'Pattern') showPattern()
  else area.replaceChildren(s.kit ? mixer() : playingControls())
  if (!editor.folded) {
    const routes = $('.link-list', area)
    if (routes) {
      routes.scrollTop = v.linkScroll || 0
      locateRoute(routes, v.route)
      routes.addEventListener(
        'scroll',
        () => {
          v.linkScroll = routes.scrollTop
        },
        { passive: true }
      )
    }
    const scroll = $('.motions', area)
    if (scroll) rememberScroll(scroll, v.scroll, n)
    if (n === 'Routes' && v.follow.from)
      into($('[data-source="' + v.follow.from + '"]', list), list)
  }
  // changing panels can change the useful height without resizing the desk.
  scheduleDockFit()
  refresh()
}

export { lower, peek }
