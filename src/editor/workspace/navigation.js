import {
  defs,
  isImpactSource,
  labels,
  readsHits,
  modulators,
  shapes,
  syncControls
} from '../../knf/patch/catalog.js'
import { $, short } from '../fabric/elements.js'
import { selectEditor } from './desk/selection.js'
import { controlPath, hitTiming } from '../model/control_path.js'
import { address, paths, targetTypes } from '../model/patch.js'
import { get, grainTargets, part, targetPad, editor, playsHits } from './context.js'
import { toggleMap, revealPart, reveal, selected } from './focus.js'
import { linkMode, modPath, receiving } from './driver.js'
import { listen } from './listening.js'
import { refresh } from './live.js'
import { locateRoute, nearbyRoute } from './route_selection.js'
import { into, rememberViewport } from './scroll.js'

export function showWorkspace() {
  if (editor.dockMode !== 'single' || editor.folded) return
  editor.folded = true
  editor.redraw.dock()
}

function setView(view, keepVisit = false) {
  showWorkspace()
  if (view === editor.layout && !editor.view.drawingId && !editor.view.together) return
  if (!editor.view.drawingId && !editor.view.together)
    editor.view.scroll[editor.layout] = $('#editors').scrollTop
  editor.view.drawingId = null
  editor.view.together = null
  if (view !== editor.layout && !keepVisit) editor.view.visit = null
  editor.layout = view
  if (view === 'Ranges') editor.view.scroll.Ranges = 0
  editor.redraw.toolbar()
  editor.redraw.editors()
  reveal(editor.view.focus, view === 'Ranges')
  if (view === 'Time')
    $('#editors .time-row.current .timeline-name .flat')?.focus({ preventScroll: true })
  editor.documents.navigate()
}

// A temporary group of full editors shares the controls on the strip or
// the destinations of a gesture. The regular Desk and its pins stay put.
function groupTargets(paths) {
  const ids = new Set(),
    fields = new Set(),
    pads = new Set()
  const s = editor.session
  for (const path of paths) {
    const [id, key] = path.split('.')
    const m = get(id),
      pad = targetPad(id)
    if (!m || !(targetTypes.has(m.kind) || modulators.includes(m.kind)) || !defs[m.kind][key])
      continue
    if (s.local && pad && pad !== s.pad) continue
    if (pad) pads.add(pad)
    fields.add(path)
    ids.add(s.panelId(id))
  }
  return { ids: [...ids], fields, multi: pads.size > 1 }
}

// follow the receiver through edits and undo. the sender can change
// without either module disappearing from the instrument.
export function inputPair(receiver) {
  const plug = get(receiver)
  if (!plug) return
  if (plug.kind === 'route') return controlPath(editor.session, plug)
  const target = receiving(plug)
  const source = get(plug.triggerFrom ?? plug.driver ?? plug.from)
  if (!source || !target) return
  if (plug.triggerFrom) {
    if (!isImpactSource(source)) return
    const timing = hitTiming(source)
    if (modulators.includes(target.kind) && !readsHits(target)) return
    if (readsHits(target))
      return {
        title: source.name + ' → ' + target.name,
        paths: [address(source, timing), address(target, 'first')],
        source,
        target
      }
    const active = playsHits(target)
    const readers = active ? grainTargets(source) : [target]
    return {
      title: labels[source.kind] + (active ? ' → Grains' : ' · Inactive'),
      paths:
        readers.length > 1
          ? [...readers.map((m) => address(m, 'first')), address(source, timing)]
          : [address(source, timing), address(target, 'seek')],
      source,
      target
    }
  }

  const wire = plug.kind === 'wire'
  if (!wire && !target.driver) return
  const mode = linkMode(plug)
  const pitch = Object.hasOwn(source, 'pitch') ? 'pitch' : 'level'
  if (mode.clock) {
    const paths = Object.keys(syncControls).map((key) => address(plug, key))
    paths.push(address(plug, 'depth'), address(target, 'ratio'))
    return { title: mode.name, paths, source, target, mode }
  }
  const paths = [wire ? address(plug, 'depth') : address(source, pitch)]
  for (const fx of modPath(source, plug)) paths.push(address(fx, 'on'))
  paths.push(address(target, wire ? 'pitch' : 'fm'))
  return { title: mode.name, paths, source, target, mode }
}

export function editInput(receiver) {
  const pair = inputPair(receiver)
  if (!pair) return open(receiver)
  const { source, target, title, paths } = pair
  const { together, focus } = editor.view
  if (together?.receiver === receiver) return open(focus === target.id ? source.id : target.id)
  openGroup(title, paths, { receiver })
  if (target.triggerFrom && paths.length > 2) open(target.id)
  else if (get(receiver).kind === 'route') reveal(editor.view.focus)
}

function openGroup(title, paths, { response = false, receiver, route } = {}) {
  const { ids, fields, multi } = groupTargets(paths)
  if (!ids.length) return
  showWorkspace()
  const { view: v } = editor
  const editors = $('#editors')
  if (!v.together && !v.drawingId) v.scroll[editor.layout] = editors.scrollTop
  const previous = v.together?.previous || {
    focus: v.focus,
    part: v.part,
    drawingId: v.drawingId,
    pad: editor.session.pad,
    width: editors.clientWidth,
    height: editors.clientHeight
  }
  v.together = { title, previous, paths: [...paths], ids, fields, multi, response, receiver }
  v.drawingId = null
  v.scroll.Together = 0
  if (route) {
    v.together.from = v.follow.from
    v.route = route.id
    v.focus = route.to
  } else if (!ids.includes(editor.session.panelId(v.focus))) v.focus = ids[0]
  toggleMap(false)
  followGroupMember(v.focus)
  editor.redraw.editors()
  if (route) {
    openField(route.to, route.key)
    locateRoute($('#lower .link-list'), route.id)
  }
}

export function drawingEntry(m, caption, detail) {
  const label = shapes[m.kind].editor
  const button = short(label, caption, () => openDrawing(m))
  button.dataset.drawingLink = ''
  if (detail) button.title = label + ' · ' + detail
  return button
}

function openDrawing(m) {
  showWorkspace()
  const v = editor.view
  if (!v.drawingId) v.scroll[$('#editors').dataset.layout] = $('#editors').scrollTop
  if (v.drawingId !== m.id) v.scroll.Drawing = 0
  v.focus = v.drawingId = m.id
  v.part = part(m.id).id
  toggleMap(false)
  editor.redraw.editors()
}

function closeDrawing() {
  const { drawingId, together } = editor.view
  if (together) {
    editor.view.drawingId = null
    editor.redraw.editors()
  } else setView(editor.layout)
  const anchor = $('#editors [data-module="' + drawingId + '"] [data-drawing-link]')
  if (anchor?.offsetWidth) anchor.focus({ preventScroll: true })
}

function dockPosition() {
  const { aux, fold, raised, follow, route, routeBack, linkScroll } = editor.view
  return { aux, fold, raised, follow, route, routeBack, linkScroll }
}

function editorPosition() {
  const { pad, scope, active } = editor.session
  const { focus, event } = editor.view
  return { pad, scope, side: active, focus, event }
}

function restorePad(position) {
  const { pad, scope } = position
  const s = editor.session
  if ((pad === s.pad && scope === s.scope) || get(pad)?.kind !== 'pad') return false
  selectPad(pad, scope, position)
  return true
}

function returnDock(detail) {
  const { view: v, session } = editor
  const target = detail?.target
  if (!target) {
    if (v.returnTo) return null
    if (v.aux === 'Routes') return v.routeBack
  }

  const previous = dockPosition()
  const parent = previous.routeBack?.target
  // go back through actual inputs. changing sources in the palette or
  // reopening a Base dial must not stack visits to the same control.
  const sameControl =
    previous.aux === 'Routes' &&
    target &&
    previous.follow.to === target.to &&
    previous.follow.key === target.key
  if (target && previous.routeBack && !sameControl) {
    const upstream =
      !parent || paths(session.p, target.to).some((l) => l.to === parent.to && l.key === parent.key)
    if (!upstream || previous.follow.from !== target.to) previous.routeBack = null
  }

  const position = editorPosition()
  return {
    target,
    title: detail?.title ?? previous.aux,
    side: position.side,
    restore() {
      Object.assign(editor.view, previous)
      if (!target || !restorePad(position)) editor.redraw.dock()
      if (target && get(position.focus)) highlight(position.focus)
      detail?.show?.()
    }
  }
}

function follow(f = {}, route = '', back = returnDock()) {
  editor.view.routeBack = back
  const s = editor.session
  if (f.from && !route) route = nearbyRoute(f.from, s.recentPart, s.pad)?.id ?? ''
  editor.view.route = route
  editor.view.linkScroll = 0
  editor.view.follow = f
  editor.view.aux = 'Routes'
  editor.folded = false
  editor.redraw.dock()
}

function allRoutes() {
  follow({}, editor.view.route)
}

export function editRepeat(rule, source, visible = true) {
  const choices = (editor.view.repeatValues ??= {})
  choices[rule.id] = { id: source.id, visible }
  open(rule.id)
}

function setDock(name) {
  if (name === 'Routes' && editor.view.aux === 'Routes') return allRoutes()
  editor.view.routeBack = null
  editor.view.aux = name
  editor.folded = false
  editor.redraw.dock()
}

function openPart(b, target) {
  showWorkspace()
  const { session: s, view: v, layout } = editor
  if (v.visit?.send) v.visit = null
  if (b && v.aux === 'Routes' && v.follow.from) {
    const link = nearbyRoute(v.follow.from, b)
    if (link) {
      v.route = link.id
      locateRoute($('#lower .link-list'), v.route)
    }
  }
  const focus = target ?? s.editorFor(b)
  const inLayout = !v.drawingId && !v.together

  // A part already has a lane in Time. Keep the timeline open.
  if (b && layout === 'Time' && inLayout) {
    toggleMap(false)
    selectEditor(focus)
    selected()
    reveal(focus)
    return
  }

  const owner = b?.id || 'bus'
  if (layout !== 'Time' && (!b || b.pad === s.pad) && owner !== v.desk.owner) {
    v.desk.enter(s, owner)

    // Resume the previous scroll position unless jumping to a specific module.
    if (!target && inLayout && layout === 'Desk' && v.desk.current.slots.length) {
      toggleMap(false)
      selectEditor(focus)
      editor.redraw.editors()
      reveal(focus, true)
      return
    }
  }
  open(focus)
}

// remember the actual connection through renames and undo. discard a
// shortcut if the relationship no longer exists on this side.
function visitOrigin() {
  const { view: v, session: s } = editor
  const back = v.visit
  if (!back) return
  const from = get(back.from)
  const to = get(back.to)
  if (back.side === s.active && from && to) {
    if (back.destination) {
      if (get(back.destination)?.to === to.id && targetPad(to.id) === s.pad) return from
    } else if (back.send) {
      const send = get(back.send)
      const lane = from.kind === 'lane' ? from : to
      const owner = from.kind === 'part' ? from : to
      if (send?.to === lane.id && part(send.id) === owner) return from
    } else if (from.listen === to.id || to.listen === from.id) return from
  }
  v.visit = null
}

function showEndpoint(m, focus) {
  // Desk rebuilds its strip on an audio jump. A dock-only visit leaves it mounted.
  if (editor.layout !== 'Desk' || m.kind === 'follower') editor.redraw.context()
  if (m.kind === 'part') {
    if (!focus) return openField(m.amp.id, 'level', false)
    if (editor.layout === 'Time') return openPart(m)
    return open(part(focus) === m ? focus : editor.session.editorFor(m))
  }
  open(m.id)
  if (m.kind === 'follower') selected()
}

export function beginVisit(from, to, send) {
  const { view: v, layout } = editor
  const back = { ...editorPosition(), layout, from: from.id, to: to.id, send: send?.id }
  // keep the way back when crossing a return to another part.
  if (v.visit?.to === from.id && v.visit.from !== to.id) back.previous = v.visit
  if (from.kind === 'follower' || to.kind === 'follower' || to.kind === 'pad')
    back.dock = dockPosition()
  v.visit = back
  if (send && layout !== 'Desk') editor.redraw.context()
  return back
}

export function saveEditors(back) {
  const { focus, together, drawingId } = editor.view
  back.editors = { focus, together, drawingId }
  back.restoreViewport = rememberViewport()
}

// A macro can lead through several pads. Keep one way back to the original stroke.
export function visitDestination(link) {
  const { session: s, view: v } = editor
  const pad = targetPad(link.to)
  if (!pad || pad === s.pad || v.together?.ids.includes(s.panelId(link.to))) return
  const previous = v.visit?.destination && visitOrigin()
  if (previous?.id === pad) return returnFromVisit()
  if (!previous) {
    const back = beginVisit(s.padData, get(link.to))
    back.dock = dockPosition()
    saveEditors(back)
  }
  v.visit.destination = link.id
  v.visit.to = link.to
}

function traceListener(from, to) {
  const { view: v, session: s } = editor
  if (visitOrigin() === to && v.visit.to === from.id) return returnFromVisit()
  const back = beginVisit(from, to)
  // A follower can sit beside the control that led here. Keep that view,
  // including any grouped editors, while visiting the part it hears.
  if (from.kind === 'follower' || v.together || v.drawingId) {
    saveEditors(back)
    if (v.together || v.drawingId) setView(editor.layout, true)
  } else if (from.kind === 'part' && part(v.focus) !== from) {
    back.focus = s.editorFor(from)
    if (back.dock) openPart(from)
  }
  showEndpoint(to)
}

function returnFromVisit() {
  const from = visitOrigin()
  if (!from) return
  const v = editor.view
  const back = v.visit
  restorePad(back)
  v.visit = back.previous
  if (back.layout !== editor.layout) setView(back.layout, true)
  if (back.dock) {
    Object.assign(v, back.dock)
    editor.redraw.dock()
  }
  if (back.editors) {
    Object.assign(v, back.editors)
    editor.redraw.editors()
    back.restoreViewport()
    return
  }
  showEndpoint(from, back.focus)
}

function followGroupMember(target) {
  const { view: v, session: s } = editor
  if (!s.kit || !v.together || s.local) return
  const pad = targetPad(target)
  if (!pad || pad === s.pad) return
  s.select(pad)
  v.event = s.eventFor(v.event)?.id
  editor.redraw.all({ keepEditors: true })
}

// choose the layer before mounting the desk, including keyboard jumps from another row.
export function openFromTime(id) {
  selectEditor(id)
  setView('Desk')
  $('#editors .module.current .node-title')?.focus({ preventScroll: true })
}

function open(target, panel = false) {
  toggleMap(false)
  const { session: s, view: v } = editor
  const id = s.panelId(target)
  const m = get(id)
  if (!m) return
  if (m.kind === 'input' || (m.kind === 'macro' && !v.together?.ids.includes(id))) {
    follow({ from: id })
    return
  }
  if (m.kind === 'repeat' && !v.together?.ids.includes(id)) {
    v.rule = id
    setDock('Repeat')
    return
  }
  if ((m.kind === 'pad' || modulators.includes(m.kind)) && !v.together?.ids.includes(id)) {
    if (m.kind === 'pad' && s.pad !== id) selectPad(id)
    setDock(m.kind === 'pad' ? 'Kit' : 'Motion')
    // a timeline row and its editor can share the same module id.
    const strip = $('.motions')
    into($('[data-module="' + id + '"]', strip), strip)
    return
  }
  showWorkspace()
  const source = part(target)
  if (v.together?.ids.includes(id)) followGroupMember(target)
  else if (source && s.pad !== source.pad) selectPad(source.pad, '')
  if (v.drawingId) {
    if (shapes[m.kind]?.editor && !panel) return openDrawing(m)
    v.drawingId = null
  }
  if (v.together) {
    if (v.together.ids.includes(id)) {
      selectEditor(target)
      if (!$('.together')) editor.redraw.editors()
      else if (v.together.response) {
        editor.redraw.context()
        refresh()
      }
      selected()
      reveal(id)
      return
    }
    v.together = null
  }
  const board = $('#editors .board.desk')
  const here = $('#editors:not([data-layout="Drawing"]) [data-module="' + id + '"]')
  const sameDesk = board && board.dataset.owner === v.desk.owner
  if (sameDesk && here) {
    selectEditor(target)
    editor.redraw.context()
    selected()
    reveal(id)
    return
  }

  selectEditor(target)
  if (!board && here?.getClientRects().length && !$('.together')) {
    selected()
    reveal(id)
    return
  }
  if (editor.layout === 'Time' && m.kind !== 'amp') return setView('Desk', true)
  editor.redraw.editors()
  reveal(id)
}

// A value on a strip or in a stroke comparison may live outside a module panel.
export function openControl(m, key) {
  if (m.kind === 'route') {
    const mode = key === 'amount' || key === 'on' ? '' : 'Details'
    follow({ to: m.to, key: m.key, mode }, m.id)
    return focusField($('#lower'), address(m, key))
  }
  if (m.kind === 'part' && key === 'on') {
    openPart(m)
    if (!$('#map').offsetWidth) toggleMap(true)
    return $('#map button[data-control="' + address(m, key) + '"]')?.focus()
  }
  if (m.kind === 'part' && key === 'stack') return openField(m.amp.id, 'stackDetune', false)
  if (m.kind === 'part' || (m.kind === 'pad' && key === 'altMax')) {
    editor.view.rangeKey = key.startsWith('key')
    const b = m.kind === 'part' ? m : editor.session.group[0]
    editor.view.focus = editor.session.editorFor(b)
    if (editor.layout === 'Ranges' && !editor.view.drawingId && !editor.view.together)
      editor.redraw.editors()
    else setView('Ranges')
    return focusField($(m.kind === 'part' ? '#editors' : '#context'), address(m, key))
  }
  const shape = shapes[m.kind]
  if (shape?.editor && shape.key === key) return openDrawing(m)
  if (editor.layout === 'Time' && m.kind === 'amp') {
    const field = $('#editors [data-control="' + address(m, key) + '"]')
    if (!field) setView('Desk')
  }
  openField(m.id, key)
}

export function focusField(area, path) {
  if (!path) return
  const field = Array.from(area.querySelectorAll('[data-control="' + path + '"]')).find(
    (node) => !node.closest('[hidden]')
  )
  const selector = '.kf-edit,button:not([tabindex="-1"])'
  const control = field?.matches(selector) ? field : field?.querySelector(selector)
  control?.focus({ preventScroll: true })
  return field
}

function openField(id, key, showPanel = true, panel) {
  // a connection can be edited on either oscillator. keep that oscillator focused.
  const node = get(id)
  const wire = node?.kind === 'wire'
  panel ??= wire && node.to && node.to === editor.view.focus ? node.to : editor.session.panelId(id)
  open(wire ? panel : id, showPanel)
  const card = $(':is(#editors, .motions) [data-module="' + panel + '"]')
  if (!card) return
  card.showField?.(key, id)
  // opening a drawing replaces the card and its controls.
  const drawing = editor.view.drawingId === panel
  const area = drawing ? $('#editors') : card.querySelector('[data-wire="' + id + '"]') || card
  const field = focusField(area, address(node, key))
  if (drawing && field) into(field, area)
}

function highlight(id, heldPaths) {
  if (id === editor.view.focus) return editor.redraw.path(true)
  followGroupMember(id)
  selectEditor(id)
  if (!editor.view.together && editor.layout === 'Desk') editor.redraw.context()
  if (editor.view.together?.response) {
    editor.redraw.context()
    refresh()
  }
  selected(heldPaths)
  revealPart()
}

function selectPad(pad, scope = '', previous) {
  toggleMap(false)
  const s = editor.session,
    v = editor.view,
    changed = pad !== s.pad
  if (!changed && scope === s.scope) return
  if (changed && !scope && !previous && v.together?.multi) {
    const member = v.together.ids.find((id) => targetPad(id) === pad)
    if (member) return open(member)
  }
  s.select(pad, scope)
  if (changed) {
    if (!v.visit) listen('')
    v.focus = previous?.focus ?? s.editorFor()
    if (!previous && v.aux === 'Routes' && v.follow.from) {
      const link = nearbyRoute(v.follow.from, s.recentPart, pad)
      if (link) v.route = link.id
    }
    v.together = null
    if (v.drawingId) v.drawingId = shapes[get(v.focus)?.kind]?.editor ? v.focus : null
    v.event = s.eventFor(previous?.event ?? v.event)?.id
    // only a destination on the previous pad goes out of scope.
    // a source and the full connection list both span the kit.
    const target = targetPad(v.follow.to)
    if (!previous && target && target !== pad) {
      v.routeBack = null
      if (v.aux === 'Routes') v.follow = {}
    }
  }
  editor.redraw.all()
  if (changed) reveal(v.focus)
}

function pin(id) {
  const { view: v, session } = editor
  const { desk } = v
  desk.pin(id)
  if (editor.layout !== 'Time' && !v.together && !v.drawingId) {
    if (session.panelId(v.focus) === id && desk.owner !== v.part && !desk.kept.includes(id))
      selectEditor(session.editorFor(get(desk.owner) ?? null))
    editor.redraw.context()
    const board = $('#editors .board.desk')
    board?.sync()
    board?.fit()
    refresh()
  }
  selected()
}

function selectStroke(scope) {
  selectPad(editor.session.pad, scope)
}

export {
  setView,
  openDrawing,
  groupTargets,
  openGroup,
  closeDrawing,
  follow,
  allRoutes,
  dockPosition,
  returnDock,
  setDock,
  openPart,
  traceListener,
  visitOrigin,
  returnFromVisit,
  open,
  openField,
  highlight,
  selectPad,
  pin,
  selectStroke
}
