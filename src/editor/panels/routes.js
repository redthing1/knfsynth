import { defs, modulators } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import {
  div,
  span,
  row,
  head,
  panel,
  gap,
  $,
  short,
  cmd,
  icon,
  pressed
} from '../fabric/elements.js'
import { openCommands } from '../fabric/menu.js'
import { symbol } from '../fabric/symbols.js'
import { voiceLinks } from '../model/variation.js'
import { hasMotion } from '../model/route_motion.js'
import { available, offered, requires } from '../model/assignment.js'
import { upstream, blockedSources } from '../model/movements.js'
import {
  destinations as patchDestinations,
  dockedTargets,
  title as patchTitle,
  isSource,
  spec
} from '../model/patch.js'
import {
  get,
  getSource,
  part,
  targetPad,
  val,
  tint,
  editor,
  clipboard
} from '../workspace/context.js'
import { power, segments } from '../workspace/controls.js'
import { linkName } from '../workspace/driver.js'
import { live } from '../workspace/live.js'
import { openField, openGroup, follow, allRoutes, returnDock } from '../workspace/navigation.js'
import { into } from '../workspace/scroll.js'
import { routeControls, pasteResponse, connect, quickSources, sourceChoices } from './connection.js'
import { dampingEditor } from './damping.js'
import { depths } from './depths.js'
import { voiceEditor } from './voices.js'
import { sources, sourceEditor } from './motion.js'
import { keepButton } from './strip.js'
import { together } from './together.js'

function assignments(f = editor.view.follow) {
  const { session: s } = editor
  return s.p.links.filter(
    (l) =>
      (!f.from || l.from === f.from || l.via === f.from) &&
      (!f.to || l.to === f.to) &&
      (!f.key || l.key === f.key)
  )
}

function markRoute(list, id) {
  const selected = $('.selected', list)
  if (selected?.dataset.route === id) return selected
  selected?.classList.remove('selected')
  const row = $('[data-route="' + id + '"]', list)
  row?.classList.add('selected')
  return row
}

function locateRoute(list, id) {
  if (!id) return
  const row = markRoute(list, id)
  if (row) into(row, list)
}

function showLink(link, { created } = {}) {
  if (created) return follow({ from: link.from }, link.id)
  editor.view.route = link.id
  locateRoute($('#lower .link-list'), link.id)
}

function connectFrom(from, to) {
  const s = editor.session
  const fields = defs[to.kind]
  return offered(s, to)
    .filter((key) => fields[key].span && available(s, to, key))
    .map((key) => cmd(fields[key].name, () => showLink(connect(from, to.id, key))))
}

function targetPath(m) {
  const pad = get(part(m.id)?.pad)
  const path = patchTitle(editor.session.p, m)
  return pad ? pad.name + ' · ' + path : path
}

function destinations(from) {
  const { session: s } = editor
  const blocked = upstream(s.p, [from])
  const nearby = [],
    rest = []
  for (const m of patchDestinations(s.p)) {
    if (blocked.has(m.id) || (from === 'stackIndex' && blockedSources(s.p, m).has(from))) continue
    const fields = connectFrom(from, m)
    if (!fields.length) continue
    const name = targetPath(m)
    const items = s.kit && targetPad(m.id) === s.pad ? nearby : rest
    items.push(cmd(name, (anchor) => openCommands(anchor, 'Destination on ' + name, fields)))
  }
  return [...nearby, ...rest]
}

function destination(l, { caption, header } = {}) {
  const target = get(l.to)
  const b = part(l.to)
  const field = spec(editor.session.p, target, l.key).name
  const path = targetPath(target)
  const name = path + ' · ' + field
  const showWire = header && target.kind === 'wire' && l.key === 'depth'
  const label = span('route-path')
  const go = short(
    'Reveal ' + name,
    showWire ? label : [label, span('route-field', ' · ' + field)],
    () => {
      // a modulation destination normally opens in this same dock.
      // give it a full editor above so the source remains in reach.
      if (dockedTargets.has(target.kind) && !editor.view.together?.ids.includes(l.to))
        openGroup(name, [l.to + '.' + l.key])
      openField(l.to, l.key)
      const box = $('#editors [data-knob="' + l.to + '.' + l.key + '"]')
      if (box) {
        into(box, $('#editors'))
        box.animate([{ opacity: 0.32 }, { opacity: 1 }], { duration: 360 })
      }
    },
    'key destination'
  )
  if (!b && target.kind !== 'pad')
    go.title += modulators.includes(target.kind) ? ' · motion' : ' · shared'
  return live(go, () => {
    const needs = requires(editor.session, target, l.key)
    const where = showWire ? linkName(target) : caption || path
    const text = needs ? needs + ' only · ' + where : where
    if (label.textContent !== text) label.textContent = text
  })
}

function linkRow(l, columns, focus) {
  const target = get(l.to)
  const go = !focus && destination(l, { caption: columns && columns.caption(l) })
  const r = columns ? columns.column(l, target, go) : inputRow(l, go, focus)
  tint(r, getSource(l.from))
  r.dataset.route = l.id
  return live(r, (n) =>
    n.classList.toggle('muted', !!requires(editor.session, target, l.key) || !val(l, 'on'))
  )
}

function inputRow(l, go, focus) {
  const visit = (from) => {
    const back = focus
      ? returnDock({ target: focus, title: patchTitle(editor.session.p, get(l.to), l.key) })
      : editor.view.routeBack
    follow({ from }, l.id, back)
  }
  const compact = focus && focus.mode !== 'Details'
  const parts = routeControls(l, visit, { focused: !!focus, compact })
  if (compact) {
    return div(
      'link-card',
      row('link-title', power(l), parts.input, parts.multiplier, gap(), parts.options),
      parts.curve,
      row('link-amount', parts.amount, parts.depth)
    )
  }
  return row(
    'link-row',
    row(
      'link-input',
      power(l),
      parts.input,
      parts.multiplier,
      parts.viaLevel || span('via-space'),
      parts.scale,
      parts.curve
    ),
    row(
      'link-output',
      parts.amount,
      parts.depth,
      go && symbol('right'),
      go,
      parts.follow,
      parts.options
    )
  )
}

function routeModes(source, count, positions) {
  if (!source || !count) return []
  if (positions) return ['Depths', positions, 'Curves']
  const motion = hasMotion(source)
  if (count === 1) return motion ? ['Travel', 'Curve'] : []
  return motion ? ['Depths', 'Travel', 'Curves'] : ['Depths', 'Curves']
}

function routeTable() {
  let f = editor.view.follow
  if (
    (f.from && !isSource(get(f.from))) ||
    (f.to && (!get(f.to) || !spec(editor.session.p, get(f.to), f.key)?.span))
  )
    editor.view.follow = f = {}
  const title = f.to
    ? targetPath(get(f.to)) + ' · ' + spec(editor.session.p, get(f.to), f.key).name
    : f.from
      ? getSource(f.from).name
      : 'All connections'
  const top = head('link-header')
  const back = editor.view.routeBack
  if (back) top.append(icon('Return to ' + back.title, 'left', back.restore))
  if (f.from || f.to) top.append(short('Show all connections', 'All', allRoutes), symbol('right'))
  const source = f.from && getSource(f.from)
  const own = assignments()
  const aligned = source?.kind === 'variation' ? voiceLinks(editor.session, source) : []
  const name = editor.session.kit ? 'Hit' : 'Voice'
  const positions = aligned.some((l) => l.from === f.from) && name + 's'
  const modes = routeModes(source, own.length, positions)
  const mode = modes.includes(f.mode) ? f.mode : modes[0]
  const voices = positions && mode === positions && voiceEditor(source, aligned, f, name)
  const links = voices ? aligned : own
  const columns =
    source && links.length && mode !== 'Curves' && depths(source, links, mode === 'Travel', voices)
  top.append(f.to ? destination(f, { header: true }) : voices?.title || span('where', title))
  if (columns?.factor) top.append(columns.factor)
  if (links.length && !voices && !f.to) top.append(span('route-count', String(links.length)))
  top.append(gap())
  if (modes.length) {
    top.append(
      segments('Edit assignments', modes, mode, (mode) =>
        follow({ ...f, mode }, editor.view.route, back)
      )
    )
  }
  if (f.to) {
    if (links.length) {
      const detailed = f.mode === 'Details'
      const toggle = () =>
        follow({ to: f.to, key: f.key, mode: detailed ? '' : 'Details' }, editor.view.route, back)
      top.append(pressed(short('Show response settings', 'Details', toggle), detailed))
    }
    const keep = keepButton(get(f.to), f.key)
    if (keep) top.append(keep)
    if (clipboard.response)
      top.append(
        short('Paste response', 'Paste ' + clipboard.response.source.name, () =>
          pasteResponse(f, showLink)
        )
      )
    top.append(menu('Add source to ' + title, () => sourceChoices(f, showLink), '+ Source'))
  } else if (f.from) top.append(menu('Assign ' + title, () => destinations(f.from), '+ Target'))
  else
    top.append(
      menu(
        'Choose a source',
        () => sources().map((m) => cmd(m.name, () => follow({ from: m.id }))),
        '+ Route'
      )
    )
  const list = div('link-list')
  const select = (e) => {
    const id = e.target.closest('[data-route]')?.dataset.route
    if (!id) return
    editor.view.route = id
    markRoute(list, id)
  }
  list.addEventListener('pointerdown', select)
  list.addEventListener('focusin', select)
  if (f.from) {
    const editors = together.button(
      title,
      links.map((l) => l.to + '.' + l.key)
    )
    if (editors) top.insertBefore(editors, top.lastChild)
  }
  if (columns) list.classList.add('depths')
  if (f.to && links.length)
    list.classList.add(f.mode === 'Details' ? 'link-settings' : 'link-cards')
  for (const l of links) list.append(linkRow(l, columns, f.to && f))
  if (!links.length) {
    if (f.to) list.append(quickSources(f, showLink))
    else
      list.append(
        span(
          'quiet',
          f.from
            ? 'Choose + Target or drag ' + title + ' onto a control.'
            : 'Drag a source onto a control.'
        )
      )
  }
  const out = panel('connections inset', top, list)
  if (voices) return div('route-focus voice-focus', voices.picker, out)
  if (source?.id === 'damp') return div('route-focus', dampingEditor(source), out)
  if (modulators.includes(source?.kind)) {
    return div('route-focus', sourceEditor(source), out)
  }
  return out
}

export { routeTable, locateRoute }
