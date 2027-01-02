import { modulators } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { div, span, row, head, panel, gap, $, short, cmd, pressed } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { voiceLinks } from '../model/variation.js'
import { hasMotion } from '../model/route_motion.js'
import { requires } from '../model/assignment.js'
import { title as patchTitle, spec, paths, incoming } from '../model/patch.js'
import { get, getSource, val, tint, editor, clipboard } from '../workspace/context.js'
import { power, segments } from '../workspace/controls.js'
import { destination, targetPath } from './route_target.js'
import { live } from '../workspace/live.js'
import { compareAlias } from '../fabric/choice_hold.js'
import { listenRoute } from '../model/choices.js'
import { comparisonButtons, inspectRoutes } from '../workspace/model_comparison.js'
import { follow, allRoutes, returnDock } from '../workspace/navigation.js'
import { groupRoute, routeGroups } from '../model/route_groups.js'
import { markRoute, locateRoute } from '../workspace/route_selection.js'
import {
  routeControls,
  pasteResponse,
  quickSources,
  sourceChoices,
  sources,
  targetMenu
} from './connection.js'
import { controlHistory } from './control_trace.js'
import { dampingEditor } from './damping.js'
import { depths } from './depths.js'
import { voiceEditor } from './voices.js'
import { sourceEditor } from './motion.js'
import { keepButton } from './strip.js'
import { together } from './together.js'

function assignments({ from, to, key }) {
  const { p } = editor.session
  if (from) return paths(p, from)
  if (to) return incoming(p, to, key)
  return p.links
}

function targetJump(groups, count, list, besideSource) {
  const choices = () =>
    groups.map((group) => {
      const { part, pad, links } = group
      const current = get(editor.view.route)
      const name = [...new Set([pad?.name, part?.name].filter(Boolean))].join(' · ') || 'Shared'
      const jump = () => {
        editor.view.route = groupRoute(editor.session, group, current).id
        const row = locateRoute(list, editor.view.route)
        if (row) $('.destination', row)?.focus({ preventScroll: true })
      }
      return { name, action: jump, hint: String(links.length), current: links.includes(current) }
    })
  const text = besideSource ? ['→ ' + count] : [String(count), span('', 'targets')]
  return menu('Jump to target', choices, [...text, symbol('down')], 'key target-jump')
}

function showLink(link, { created } = {}) {
  if (created) return follow({ from: link.from }, link.id)
  editor.view.route = link.id
  locateRoute($('#lower .link-list'), link.id)
}

function linkRow(l, columns, focus, meter) {
  const target = get(l.to)
  const go = !focus && destination(l, { caption: columns && columns.caption(l) })
  const r = columns ? columns.column(l, target, go) : inputRow(l, go, focus, meter)
  tint(r, getSource(l.from))
  r.dataset.route = l.id
  return live(r, (n) =>
    n.classList.toggle('muted', !!requires(editor.session, target, l.key) || !val(l, 'on'))
  )
}

function inputRow(l, go, focus, meter) {
  const visit = (from) => {
    if (!focus) return follow({ from }, l.id, editor.view.routeBack)
    const button = from === l.from ? '.source' : '.via'
    const keyboard = document.activeElement?.hasAttribute('data-keyboard')
    const back = returnDock({
      target: focus,
      title: patchTitle(editor.session.p, get(l.to), l.key),
      show() {
        $('#lower [data-route="' + l.id + '"] ' + button)?.focus({ preventScroll: true })
      }
    })
    follow({ from }, l.id, back)
    if (keyboard) $('#lower .route-return')?.focus({ preventScroll: true })
  }
  const parts = routeControls(l, visit, { focused: !!focus })
  if (focus) {
    const count = paths(editor.session.p, l.from).length
    if (count > 1) parts.input.append(span('route-count', '→ ' + count))
    return div(
      'input-lane',
      row('link-title', power(l), parts.input, l.via && parts.multiplier),
      meter,
      row('link-amount', parts.amount, parts.depth),
      row('input-scaling', !l.via && parts.multiplier, parts.viaLevel, parts.scale, parts.follow),
      parts.curve,
      parts.options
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

// Keep the last auditioned destination as the reference, including its pad.
function routeComparison(links, field, source, list) {
  const s = editor.session
  const name = field || source.name
  const reference = field ? 'Base' : '− ' + name
  const description = field ? field + ' without modulation' : 'without ' + name
  const choices = [
    { key: 'full', label: 'Hear ' + name + ' as played', text: [symbol('right'), 'Full'] },
    {
      key: 'base',
      label: 'Hear ' + description,
      text: [symbol('right'), span('short-name', reference)]
    }
  ]
  for (const [index, link] of links.entries()) {
    const label = field
      ? 'Hear only ' + getSource(link.from).name + ' at ' + field
      : 'Hear ' + name + ' on ' + patchTitle(s.p, get(link.to), link.key) + ' alone'
    choices.push({ key: index, label, text: symbol('headphones'), style: 'icon hear' })
  }

  function hear(key) {
    const solo = typeof key === 'number'
    if (solo) {
      editor.view.route = links[key].id
      markRoute(list, editor.view.route)
    }
    const link = links.find((l) => l.id === editor.view.route) ?? links[0]
    return listenRoute(s, link, source?.id, solo ? 'only' : key)
  }

  const [full, base, ...buttons] = comparisonButtons(choices, hear, {
    live: true,
    sustain: !!field && !s.kit
  })
  return {
    header: row('comparison-keys input-keys', full, base),
    connect(lane, i) {
      const label = $(field ? '.source' : '.destination', lane)
      const button = buttons[i]
      label.before(button)
      label.title += field
        ? ' · Hold or M to hear this input alone'
        : ' · Hold or M to hear this target alone'
      compareAlias(label, button)
    }
  }
}

function destinationInputs(focus, links, list) {
  const { strip, meters } = controlHistory(get(focus.to), focus.key, links, { focus, owner: list })
  const labels = ['Source', 'Played', 'Depth', 'Response'].map((name) => span('', name))
  const lanes = div('input-lanes', div('input-head', labels), list)
  const body = div('target-routes', strip, lanes)

  // Keep the same faders and the selected instant when exposing scaling.
  const details = short('Show response settings', 'Details', () => {
    focus.mode = focus.mode === 'Details' ? '' : 'Details'
    settings()
    locateRoute(list, editor.view.route)
  })
  function settings() {
    const show = focus.mode === 'Details'
    pressed(details, show)
    body.classList.toggle('link-settings', show)
  }
  settings()
  return { body, meters, details }
}

function routeTable() {
  const f = editor.view.follow
  const field = f.to && spec(editor.session.p, get(f.to), f.key).name
  const title = f.to
    ? targetPath(get(f.to)) + ' · ' + field
    : f.from
      ? getSource(f.from).name
      : 'All connections'
  const top = head('link-header')
  const back = editor.view.routeBack
  if (back) {
    const label = back.title.split(' · ').at(-1)
    const content = [symbol('prev'), span('', label)]
    top.append(short('Return to ' + back.title, content, back.restore, 'flat route-return'))
  }
  const source = f.from && getSource(f.from)
  const own = assignments(f)
  const aligned = source?.kind === 'variation' ? voiceLinks(editor.session, source) : []
  const name = editor.session.kit ? 'Hit' : 'Voice'
  const positions = aligned.some((l) => l.from === f.from) && name + 's'
  const modes = routeModes(source, own.length, positions)
  const mode = modes.includes(f.mode) ? f.mode : modes[0]
  const voices = positions && mode === positions && voiceEditor(source, aligned, f, name)
  const list = div('link-list')
  const groups = source && !voices && own.length > 3 ? routeGroups(editor.session, own) : []
  const links = groups.length > 1 ? groups.flatMap((g) => g.links) : voices ? aligned : own
  const columns =
    source && links.length && mode !== 'Curves' && depths(source, links, mode === 'Travel', voices)
  const shared = source && !voices && links.length > 1
  const compare = (shared || (field && links.length)) && routeComparison(links, field, source, list)
  if (f.from || f.to) {
    const label = shared ? [symbol('links'), span('', 'All routes')] : 'All'
    top.append(short('Show all connections', label, allRoutes, 'key route-list'))
    if (!shared) top.append(symbol('right'))
  }
  if (!shared)
    top.append(f.to ? destination(f, { header: true }) : voices?.title || span('where', title))
  const besideSource = modulators.includes(source?.kind) && source.kind !== 'macro'
  const jump = groups.length > 1 ? targetJump(groups, links.length, list, besideSource) : null
  if (jump && !besideSource) top.append(jump)
  if (compare) top.append(compare.header)
  if (columns?.factor) top.append(columns.factor)
  if (links.length && !voices && !f.to && !shared)
    top.append(span('route-count', String(links.length)))
  top.append(gap())
  if (modes.length) {
    const choose = (mode) => follow({ ...f, mode }, editor.view.route, back)
    const options = () => modes.map((name) => cmd(name, () => choose(name)))
    top.append(
      segments('Edit assignments', modes, mode, choose),
      menu('Edit assignments', options, [mode, symbol('down')], 'key route-mode')
    )
  }
  const inputsView = f.to && links.length ? destinationInputs(f, links, list) : null
  if (f.to) {
    if (inputsView) top.append(inputsView.details)
    const keep = keepButton(get(f.to), f.key)
    if (keep) top.append(keep)
    if (clipboard.response)
      top.append(
        short('Paste response', 'Paste ' + clipboard.response.source.name, () =>
          pasteResponse(f, showLink)
        )
      )
    top.append(menu('Add source to ' + title, () => sourceChoices(f, showLink), '+ Source'))
  } else if (f.from) top.append(targetMenu(f.from, title, showLink))
  else
    top.append(
      menu(
        'Choose a source',
        () => sources().map((m) => cmd(m.name, () => follow({ from: m.id }))),
        '+ Route'
      )
    )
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
  const inputs = !f.from && !compare && inspectRoutes(links)
  const outputs = !f.to && !voices && !compare && inspectRoutes(links, f)
  links.forEach((link, i) => {
    const row = linkRow(link, columns, f.to && f, inputsView?.meters[i].element)
    if (compare) compare.connect(row, i)
    if (inputs) inputs($('.source', row), i)
    if (outputs) outputs($('.destination', row), i)
    list.append(row)
  })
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
  const out = panel('connections inset', top, inputsView?.body ?? list)
  if (voices) return div('route-focus voice-focus', voices.picker, out)
  if (source?.id === 'damp') return div('route-focus', dampingEditor(source), out)
  if (modulators.includes(source?.kind)) {
    return div('route-focus', sourceEditor(source, false, jump), out)
  }
  return out
}

export { routeTable }
