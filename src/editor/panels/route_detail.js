import { stepSources } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { div, span, row, head, panel, gap, icon, short, $, $$ } from '../fabric/elements.js'
import { beside } from '../fabric/menu.js'
import { paths, title } from '../model/patch.js'
import {
  editor,
  get,
  getSource,
  part,
  val,
  tint,
  strokeLabel,
  clipboard
} from '../workspace/context.js'
import { power } from '../workspace/controls.js'
import { live, refresh } from '../workspace/live.js'
import { say } from '../workspace/messages.js'
import { keepMove } from '../workspace/hand.js'
import { inspectRoutes } from '../workspace/model_comparison.js'
import { follow, openField, returnDock } from '../workspace/navigation.js'
import { into } from '../workspace/scroll.js'
import {
  routeControls,
  responseAction,
  pasteResponse,
  connect,
  quickSources,
  sourceChoices,
  separateSource
} from './connection.js'
import { controlHistory } from './control_trace.js'
import { destination } from './route_target.js'
import { stepRow } from './step_row.js'

// the dock remains playable. remember a control address so a structural
// edit can replace the controls under the open panel.
let active

function close(restore = false) {
  if (!active) return
  const { box, mark, events, releaseMove } = active
  active = null
  releaseMove?.()
  events.abort()
  box.remove()
  mark.setAttribute('aria-expanded', 'false')
  if (restore && mark.isConnected) mark.focus({ preventScroll: true })
}

function position() {
  if (!active) return
  const { box, mark, setting } = active
  if (!mark.getClientRects().length) return close()
  const field = setting.getBoundingClientRect()
  const card = setting.closest('.module')?.getBoundingClientRect()
  const edge = 6
  const width = box.offsetWidth
  const right = document.documentElement.clientWidth - edge
  const bottom = Math.min(innerHeight, $('#play').getBoundingClientRect().top) - edge

  // in a narrow host the list itself scrolls. leave both the target and
  // the keys playable, even if some of the module must be covered.
  const side = field.left - edge - width >= edge || field.right + edge + width <= right
  const above = field.top - 2 * edge
  const below = bottom - field.bottom - edge
  const space = side ? bottom - edge : Math.max(above, below)
  box.classList.toggle('short', space < 145)
  box.style.maxHeight = Math.min(Math.max(320, bottom * 0.7), Math.max(80, space)) + 'px'

  const height = box.offsetHeight
  const bounds = { width, height, edge, right, bottom }
  const place = (card && beside(card, field, bounds)) ||
    beside(field, field, bounds) || {
      x: edge,
      y: above > below ? edge : Math.max(edge, bottom - height)
    }
  box.style.left = Math.round(place.x) + 'px'
  box.style.top = Math.round(place.y) + 'px'
}

function visit(target, route, control = '.source') {
  const { origin, name } = active
  const back = returnDock({
    title: name,
    target: origin.target,
    show() {
      mount(origin, true)
      if (active) {
        const selector = target.from ? '[data-route="' + route + '"] ' + control : '.show-routes'
        const button = $(selector, active.box) || active.mark
        button.focus({ preventScroll: true })
      }
    }
  })
  close()
  follow(target, route, back)
}

function compact(link, meter) {
  const { origin } = active
  const src = getSource(link.from)
  const show = (from, kind) => (kind === 'steps' ? select(link) : visit({ from }, link.id))
  const controls = routeControls(link, show, {
    visitVia: (from) => visit({ from }, link.id, '.via')
  })
  const draw = responseAction(link, show)
  const count = paths(editor.session.p, src.id).length
  if (count > 1) {
    controls.input.append(span('route-count', '→ ' + count))
    controls.input.title = src.name + ' · ' + count + ' assignments'
  }

  const more = icon('Edit response from ' + src.name, 'down', () => {
    origin.expand = origin.expand === link.id ? '' : link.id
    expand()
  })
  const main = row(
    'route-summary',
    power(link),
    div('route-input', row('route-names', controls.input, controls.multiplier), meter),
    controls.amount,
    controls.depth,
    more,
    controls.options
  )
  const response = row(
    'route-response',
    controls.scale,
    controls.curve,
    draw && short(draw.name + ' from ' + src.name, 'Draw', draw.action, 'key draw-response'),
    controls.viaLevel && row('via-amount', span('', 'Via'), controls.viaLevel),
    controls.follow
  )
  const input = { to: src.id, key: 'level' }
  const steps =
    stepSources.includes(src.kind) &&
    stepRow(src, link, {
      separate: count > 1 && separateSource(link),
      input: {
        edit: () => visit(input, link.id),
        choices: () => sourceChoices(input, () => select(link))
      }
    })
  const line = tint(div('route-item', main, response, steps), src)
  line.dataset.route = link.id
  more.classList.add('disclosure')
  return live(line, (n) => n.classList.toggle('muted', !val(link, 'on')))
}

function expand() {
  const { box, origin } = active
  for (const line of $$('.route-item', box)) {
    const open = line.dataset.route === origin.expand
    $('.route-response', line).hidden = !open
    $('.disclosure', line).setAttribute('aria-expanded', open)
  }
  position()
  if (origin.expand) into($('[data-route="' + origin.expand + '"]', box), $('.route-lines', box))
}

function select(link, { created } = {}) {
  if (!active) return
  if (created && !stepSources.includes(getSource(link.from).kind))
    return visit({ from: link.from }, link.id)
  const { box } = active
  const row = $('[data-route="' + link.id + '"]', box)
  if (!row) return
  into(row, $('.route-lines', box))
  $('.kf-number', row)?.focus({ preventScroll: true })
}

function updateMove() {
  if (!active) return
  const { box, origin } = active
  const { to, key } = origin.target
  const s = editor.session
  if (active.move === s.lastMove) return
  active.move = s.lastMove
  active.releaseMove?.()
  active.releaseMove = undefined
  $('.keep-move', box)?.remove()
  const item = s.lastMove && keepMove(s.param(get(to), key))
  if (item) {
    const button = short(item.name, [item.name, span('kf-hint', item.hint)], () => {
      close()
      item.action()
    })
    item.inspect(button)
    active.releaseMove = item.trial.stop
    $('.route-lines', box).prepend(row('keep-move', button, item.tool))
  }
  position()
}

function render() {
  const { box, origin, name } = active
  const s = editor.session
  const { to, key } = origin.target
  const links = s.targets.get(origin.path) || []
  const paste =
    clipboard.response &&
    short('Paste response from ' + clipboard.response.source.name, 'Paste', () =>
      pasteResponse(origin.target, select)
    )
  const target = get(to)
  const scope = s.applies(target) && strokeLabel(s)
  const header = head(
    'link-header',
    destination(origin.target, { header: true, close }),
    gap(),
    scope && span('route-scope', scope),
    paste,
    !links.some((l) => getSource(l.from).kind === 'variation') &&
      short('Add variation to ' + name, '+ Vary', () =>
        select(s.addModulation('variation', to, key))
      ),
    links.length > 0 &&
      menu('Connect to ' + name, () => sourceChoices(origin.target, select), '+ Source'),
    short('Show in Routes', 'Routes', () => visit(origin.target, origin.expand), 'key show-routes'),
    icon('Close modulation', 'close', () => close(true))
  )
  const rows = div('route-lines')
  box.replaceChildren(header)
  if (links.length) {
    const { strip, meters } = controlHistory(target, key, links)
    box.append(strip)
    const listen = inspectRoutes(links)
    links.forEach((link, i) => {
      const line = compact(link, meters[i].element)
      listen($('.source', line), i)
      rows.append(line)
    })
  } else rows.append(quickSources(origin.target, select))
  box.append(rows)
  updateMove()
  rows.scrollTop = origin.scroll
  expand()
  rows.onscroll = () => {
    origin.scroll = rows.scrollTop
  }
  refresh()
}

function anchor(origin) {
  const region = $('#' + origin.region)
  if (!region) return
  const targets = $$('[data-target="' + origin.path + '"]', region)
  // a strip and its dial can share a destination. only the dial has
  // a modulation control to focus when the panel closes.
  const marks = targets.map((n) => (n.matches('button') ? n : $('.mod-mark', n)))
  const preferred = marks[origin.index]
  if (preferred?.getClientRects().length) return preferred
  const area = region.getBoundingClientRect()
  const shown = marks.filter((m) => m?.getClientRects().length)
  return (
    shown.find((m) => {
      const r = m.getBoundingClientRect()
      return (
        r.top < area.bottom && r.bottom > area.top && r.left < area.right && r.right > area.left
      )
    }) || shown[0]
  )
}

function selectingVoice(el, target) {
  const pick = el.closest('[data-band="stack"]')
  return pick && (pick.dataset.listen || pick.dataset.tap) === part(target)?.id
}

function mount(origin, reveal = false) {
  close()
  if (origin.side !== editor.session.active) return
  const { to, key } = origin.target
  if (!get(to)) return
  // after a redraw, try the current panel's own page before expanding it.
  if (reveal && !anchor(origin)?.getClientRects().length) {
    const id = editor.session.panelId(to)
    $('#' + origin.region + ' [data-module="' + id + '"]')?.showField?.(key, to)
    if (origin.region === 'editors' && !anchor(origin)?.getClientRects().length) openField(to, key)
  }
  const mark = anchor(origin)
  if (!mark?.getClientRects().length) return
  mark.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  const name = title(editor.session.p, get(to), key)
  const box = panel('route-detail inset')
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-label', name + ' modulation')
  mark.setAttribute('aria-expanded', 'true')
  $('#instrument').append(box)

  const events = new AbortController()
  const setting = mark.closest('[data-target]')
  active = { box, mark, setting, origin, name, events }
  // keyboard view changes and scrolling can take the anchor off screen.
  const visibility = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting && active?.mark === mark) close()
  })
  visibility.observe(mark)
  events.signal.addEventListener('abort', () => visibility.disconnect())
  const capture = { capture: true, signal: events.signal }
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (
        box.contains(e.target) ||
        setting.contains(e.target) ||
        selectingVoice(e.target, origin.target.to) ||
        e.target.closest('dialog,.play-input,#toggle,#undo,#redo')
      )
        return
      close()
    },
    capture
  )
  window.addEventListener('resize', position, capture)
  window.addEventListener(
    'scroll',
    (e) => {
      if (!box.contains(e.target)) position()
    },
    capture
  )
  render()
}

function open(node, { add, path, quick } = {}) {
  const setting = node.closest('[data-target]') || node
  const region = setting.closest('#editors,#map,#context,#play,#lower,#instrument')
  path ??= setting.dataset.target
  if (!path || !region) return
  const index = $$('[data-target="' + path + '"]', region).indexOf(setting)
  const [to, key] = path.split('.')
  if (active && setting.contains(active.mark) && !add) return close()
  const origin = {
    side: editor.session.active,
    region: region.id,
    path,
    index,
    target: { to, key },
    expand: '',
    scroll: 0
  }
  // In a split workspace an assigned desk control can borrow the dock.
  // Keep quick insertion local and leave a compact host's keyboard in reach.
  if (
    !quick &&
    !add &&
    region.id === 'editors' &&
    editor.dockMode === 'split' &&
    editor.session.targets.get(path)?.length
  ) {
    close()
    const { view } = editor
    const same = view.aux === 'Routes' && view.follow.to === to && view.follow.key === key
    if (same && !editor.folded) {
      if (view.routeBack) return view.routeBack.restore()
      return follow()
    }
    const back = returnDock({ show: () => anchor(origin)?.focus({ preventScroll: true }) })
    follow(origin.target, '', back)
    if (node.hasAttribute('data-keyboard'))
      $('#lower .control-trace')?.focus({ preventScroll: true })
    return
  }
  if (add) {
    let link
    try {
      link = connect(add, to, key)
    } catch (error) {
      return say(error.message)
    }
    mount(origin, true)
    select(link)
  } else {
    mount(origin)
    if (active && node.hasAttribute('data-keyboard')) $('button', active.box)?.focus()
  }
}

function redraw() {
  if (!active) return
  const { origin, box } = active
  const focused = document.activeElement
  const field = box.contains(focused) && focused.dataset.control
  const selector = field && '[data-control="' + field + '"]'
  const index = field && $$(selector, box).indexOf(focused)
  mount(origin)
  if (active && field) $$(selector, active.box)[index]?.focus({ preventScroll: true })
}

function escape() {
  const { together, follow } = editor.view
  if (active) close(true)
  else if (together?.from && together.from === follow.from) return false
  else if (editor.view.aux === 'Routes' && editor.view.routeBack && !editor.folded)
    editor.view.routeBack.restore()
  else return false
  return true
}

export const routeDetail = { open, close, redraw, escape, updateMove }
