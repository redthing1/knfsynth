import { math } from '../../host/wasm/module.js'
import { colors, defs, modulators } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { div, span, row, head, panel, gap, marker, $, short, cmd } from '../fabric/elements.js'
import { openCommands } from '../fabric/menu.js'
import { canvas, curve } from '../fabric/plot.js'
import { symbol } from '../fabric/symbols.js'
import { copyResponse as patchCopyResponse, uid, remove } from '../model/compose.js'
import {
  copy,
  unique,
  paths,
  destinations as patchDestinations,
  title as patchTitle,
  bipolar,
  spec
} from '../model/patch.js'
import { scoped } from '../workspace/actions.js'
import { get, part, val, tint, color, editor, clipboard } from '../workspace/context.js'
import { knob, number, fader, choice, power, source, drag } from '../workspace/controls.js'
import { live } from '../workspace/live.js'
import { say } from '../workspace/messages.js'
import { open, follow } from '../workspace/navigation.js'
import { into } from '../workspace/scroll.js'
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

function copyResponse(l) {
  clipboard.response = patchCopyResponse(editor.session.p, l, editor.session.scopeFor(l))
  say(clipboard.response.source.name + ' copied · open another control’s modulation mark to paste')
}

function showLink(link) {
  into($('[data-route="' + link.id + '"]'), $('.link-list'))
}

function pasteResponse(f) {
  try {
    showLink(editor.session.pasteResponse(clipboard.response, f.to, f.key))
  } catch (error) {
    say(error.message)
  }
}

function independent(l) {
  editor.session.edit('Separate ' + get(l.from).name, (p) => {
    const m = copy(get(l.from))
    m.id = uid(p)
    m.name = unique(p.mods, m.name)
    m.color = colors[p.mods.length % colors.length]
    p.mods.push(m)
    l.from = m.id
    editor.view.follow = { to: l.to, key: l.key }
  })
}

function actions(l) {
  const from = get(l.from)
  const list = []
  if (from.kind !== 'input' && paths(editor.session.p, l.from).length > 1)
    list.push(cmd('Give this route its own ' + from.name, () => independent(l)))
  list.push(
    cmd('Remove assignment', () => editor.session.edit('Remove assignment', (p) => remove(p, l)))
  )
  return [cmd('Copy response', () => copyResponse(l)), ...scoped(list, false)]
}

function addLink(from, to, key) {
  const s = editor.session
  editor.view.follow = { to, key }
  editor.view.aux = 'Routes'
  editor.view.fold = false

  const { link, state } = s.connect(from, to, key)
  if (state !== 'added') editor.redraw.dock()
  showLink(link)

  const local = s.scopeFor(link)
  const stroke = local && (s.scope === 'A' ? s.padData.main : s.padData.alt)
  const message = { added: 'Connected', enabled: 'Enabled', existing: 'Already connected' }
  if (stroke || state !== 'added') say(message[state] + (stroke ? ' · ' + stroke : ''))
}

function connectFrom(from, to, key) {
  const items = Object.entries(defs[to.kind]).filter(([, def]) => def.span)
  return items.map(([k, def]) => cmd(def.name, () => addLink(from, to.id, k)))
}

function destinations(from) {
  const { session: s } = editor
  return patchDestinations(s.p).map((m) =>
    cmd(patchTitle(s.p, m), (anchor) => {
      const choices = connectFrom(from, m)
      openCommands(anchor, 'Destination on ' + m.name, choices)
    })
  )
}

function plotRoute(m) {
  const g = canvas('Drag the response curve', 'route-curve')
  const trace = g.trace()
  const bi = bipolar(get(m.from))
  live(g, () => {
    const map = { scale: val(m, 'scale'), curve: val(m, 'curve') }
    const signed = bi !== (map.scale === 1)
    trace(
      curve(75, (t) => {
        const x = math.response(map, bi ? 2 * t - 1 : t, 1, bi)
        return signed ? 0.5 - x * 0.42 : 0.92 - x * 0.84
      })
    )
  })
  drag(
    g,
    'Response curve',
    () => true,
    (q) => editor.session.update(m, 'curve', 200 * (0.5 - q.y))
  )
  return g
}

function viaChoices(l) {
  const choose = (id) => editor.session.edit('Scale modulation', () => (l.via = id))
  return scoped(
    [
      cmd('No scaling', () => choose('')),
      ...sources().map((src) => cmd(src.name, () => choose(src.id)))
    ],
    false
  )
}

function sharedFollow(l) {
  const field = choice(l, 'follow', { arrows: false })
  const help = [
    'Last keeps the newest note’s response after it ends.',
    'Held follows the newest sounding key still down.',
    'Peak takes the strongest response, including releases.'
  ].join(' ')
  const button = $('button', field)
  button.title = help
  button.setAttribute('aria-description', help)
  return row('shared-follow', span('kf-caption', defs.route.follow.name), field)
}

function linkRow(l) {
  const s = editor.session,
    src = get(l.from),
    target = get(l.to),
    via = get(l.via),
    b = part(l.to)
  const pad = s.p.pads.find((d) => d.id === b?.pad)
  const name = [pad?.name, patchTitle(s.p, target, l.key)].filter(Boolean).join(' · ')
  const go = short(
    'Reveal ' + name,
    name,
    () => {
      open(l.to, true)
      const box = $('#editors [data-knob="' + l.to + '.' + l.key + '"]')
      if (box) {
        into(box, $('#editors'))
        box.animate([{ opacity: 0.32 }, { opacity: 1 }], { duration: 360 })
      }
    },
    'key destination'
  )
  const amount = knob(l, 'amount', '', { accent: 'var(--ink)' })
  const scale = choice(l, 'scale', { arrows: false })
  const viaChoice = menu(
    'Scale this connection with another source',
    () => viaChoices(l),
    via ? '× ' + via.name : '× Via',
    'key via'
  )
  const options = menu('Connection options', () => actions(l), '', 'plain')
  if (!b) go.title += ' · shared'
  const r = tint(
    row(
      'link-row',
      row(
        'link-input',
        power(l),
        source(src),
        viaChoice,
        via ? fader(l, 'viaAmount', { horizontal: true, length: 44 }) : span('via-space'),
        scale,
        plotRoute(l)
      ),
      row(
        'link-output',
        amount,
        number(l, 'amount'),
        symbol('right'),
        go,
        !b && sharedFollow(l),
        options
      )
    ),
    src
  )
  r.dataset.route = l.id
  live(r, (n) => n.classList.toggle('muted', !val(l, 'on')))
  return r
}

function routeTable() {
  let f = editor.view.follow
  if (
    (f.from && !get(f.from)) ||
    (f.to && (!get(f.to) || !spec(editor.session.p, get(f.to), f.key)?.span))
  )
    editor.view.follow = f = {}
  const title = f.to
    ? patchTitle(editor.session.p, get(f.to), f.key)
    : f.from
      ? get(f.from).name
      : 'All connections'
  const top = head('link-header')
  if (f.from || f.to)
    top.append(
      short('Show all connections', 'All', () => follow()),
      symbol('right')
    )
  top.append(span('where', title), gap())
  if (f.to) {
    const keep = keepButton(get(f.to), f.key)
    if (keep) top.append(keep)
    if (clipboard.response)
      top.append(
        short('Paste response', 'Paste ' + clipboard.response.source.name, () => pasteResponse(f))
      )
    top.append(
      menu(
        'Add source to ' + title,
        () => sources().map((m) => cmd(m.name, () => addLink(m.id, f.to, f.key))),
        '+ Source'
      )
    )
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
  const links = assignments()
  if (f.from) {
    const editors = together.button(
      title,
      links.map((l) => l.to + '.' + l.key)
    )
    if (editors) top.insertBefore(editors, top.lastChild)
  }
  for (const l of links) list.append(linkRow(l))
  if (!links.length) {
    if (f.to)
      list.append(
        row(
          'quick-sources',
          ...sources().map((m) => {
            const b = short('Connect ' + m.name, m.name, () => addLink(m.id, f.to, f.key), 'key')
            b.prepend(marker(color(m)))
            return b
          })
        )
      )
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
  if (links.length)
    top.insertBefore(span('route-count', String(links.length)), top.querySelector('.kf-slot'))
  const out = panel('connections inset', top, list)
  const source = f.from && get(f.from)
  if (modulators.includes(source?.kind)) {
    return div('route-focus', sourceEditor(source), out)
  }
  return out
}

export { routeTable, addLink }
