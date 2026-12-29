import { openCommands } from '../fabric/menu.js'
import {
  defs,
  labels,
  modulators,
  motionProcessors,
  motionTargets,
  scansContour
} from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { span, row, marker, $, short, cmd } from '../fabric/elements.js'
import { canvas, curve } from '../fabric/plot.js'
import {
  copyResponse as patchCopyResponse,
  processResponse,
  multiplyVia,
  remove
} from '../model/compose.js'
import { transfer } from '../model/assignment.js'
import { blockedSources, separate } from '../model/movements.js'
import { paths } from '../model/patch.js'
import { scoped } from '../workspace/commands.js'
import {
  get,
  getSource,
  part,
  val,
  param,
  color,
  editor,
  strokeLabel,
  clipboard
} from '../workspace/context.js'
import { knob, number, fader, choice, source, drag } from '../workspace/controls.js'
import { live } from '../workspace/live.js'
import { follow } from '../workspace/navigation.js'
import { say } from '../workspace/messages.js'
import { sources } from './motion.js'

function copyResponse(l) {
  clipboard.response = patchCopyResponse(editor.session.p, l, editor.session.scopeFor(l))
  say(clipboard.response.source.name + ' copied · open another control’s modulation mark to paste')
}

function pasteResponse(f, select) {
  try {
    select(editor.session.pasteResponse(clipboard.response, f.to, f.key))
  } catch (error) {
    say(error.message)
  }
}

export function separateSource(l) {
  const name = getSource(l.from).name
  return cmd('Give this route its own ' + name, () => {
    editor.session.edit('Separate ' + name, (p) => {
      const m = separate(p, get(l.from))
      if (editor.view.follow.from === l.from) editor.view.follow = { from: m.id }
      l.from = m.id
    })
  })
}

export function responseAction(l, visit, kind = 'contour') {
  const from = getSource(l.from)
  if (from.on === 0 || (kind === 'contour' && scansContour(from))) return
  const name = kind === 'contour' ? 'Draw response' : labels[kind]
  return cmd(name, () => {
    try {
      const node = editor.session.edit(name, (p) => processResponse(p, l, kind))
      if (visit) visit(node.id)
      else follow({ from: node.id }, l.id)
    } catch (error) {
      say(error.message)
    }
  })
}

function routeActions(l, visit) {
  const from = getSource(l.from)
  const list = ['contour', ...motionProcessors]
    .map((kind) => responseAction(l, visit, kind))
    .filter(Boolean)
  if (from.kind !== 'input' && paths(editor.session.p, l.from).length > 1)
    list.push(separateSource(l))
  list.push(
    cmd('Remove assignment', () => editor.session.edit('Remove assignment', (p) => remove(p, l)))
  )
  return [cmd('Copy response', () => copyResponse(l)), ...scoped(list, false)]
}

function connect(from, to, key) {
  const s = editor.session
  const { link, state } = s.connect(from, to, key)
  const local = s.scopeFor(link)
  const stroke = local && strokeLabel(s)
  const message = { added: 'Connected', enabled: 'Enabled', existing: 'Already connected' }
  if (stroke || state !== 'added') say(message[state] + (stroke ? ' · ' + stroke : ''))
  return link
}

function newSources({ to, key }, select) {
  // a repeat needs a playing part before it can supply accents.
  return modulators
    .filter((kind) => kind !== 'repeat')
    .map((kind) =>
      cmd(labels[kind], () => {
        const link = editor.session.addModulation(kind, to, key)
        select(link, { created: true })
      })
    )
}

function available(to) {
  const blocked = blockedSources(editor.session.p, get(to))
  return sources().filter((m) => !blocked.has(m.id))
}

function sourceChoices(target, select) {
  const existing = available(target.to).map((m) =>
    cmd(m.name, () => select(connect(m.id, target.to, target.key)))
  )
  const create = cmd('New source…', (anchor) =>
    openCommands(anchor, 'New source', newSources(target, select))
  )
  return [create, ...existing]
}

function quickSources(target, select) {
  const buttons = available(target.to).map((m) => {
    const choose = () => select(connect(m.id, target.to, target.key))
    const button = short('Connect ' + m.name, m.name, choose, 'key')
    button.prepend(marker(color(m)))
    return button
  })
  return row(
    'quick-sources',
    menu('New source', () => newSources(target, select), '+ New'),
    buttons
  )
}

function plotRoute(m) {
  const via = getSource(m.via)
  const hint = via ? ' · dashed at minimum ' + via.name : ''
  const g = canvas('Drag the response curve' + hint, 'route-curve')
  const faint = via && g.trace('base-line')
  const trace = g.trace()
  live(g, () => {
    const { minimum, maximum, signed, bipolar, at } = transfer(editor.session, m)
    const line = (level) =>
      curve(75, (t) => {
        const x = at(signed ? 2 * t - 1 : t, level)
        return bipolar ? 0.5 - x * 0.42 : 0.92 - x * 0.84
      })
    trace(line(maximum))
    if (via) faint(minimum === maximum ? '' : line(minimum))
  })
  drag(
    g,
    'Response curve',
    () => true,
    (q) => editor.session.update(m, 'curve', 200 * (0.5 - q.y))
  )
  return g
}

function viaChoices(l, visit) {
  const choose = (id) => editor.session.edit('Scale modulation', () => (l.via = id))
  const choices = scoped(
    [
      cmd('No scaling', () => choose('')),
      ...available(l.to).map((src) => cmd(src.name, () => choose(src.id)))
    ],
    false
  )
  const via = getSource(l.via)
  if (via) {
    const multiply = (factor) => {
      const product = editor.session.edit('Scale ' + via.name, (p) => multiplyVia(p, l, factor))
      visit(product.id)
    }
    const more = cmd('Multiply by…', (anchor) =>
      openCommands(anchor, via.name + ' ×', [
        cmd('New macro', () => multiply()),
        ...available(l.to).map((m) => cmd(m.name, () => multiply(m)))
      ])
    )
    choices.unshift(
      cmd('Show ' + via.name + ' assignments', () => visit(via.id)),
      ...scoped([more], false)
    )
  }
  return choices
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

function signedDepth(l) {
  const level = param(l, 'amount')
  return (value) => (value > 0 ? '+' : '') + level.format(value)
}

function routeOptions(l, visit) {
  return menu('Connection options', () => routeActions(l, visit), '', 'plain')
}

function responseControls(l, visit, plot = plotRoute) {
  const via = getSource(l.via)
  const multiplier = menu(
    'Scale this connection with another source',
    () => viaChoices(l, visit),
    via ? '× ' + via.name : '× Via',
    'key via'
  )
  return {
    multiplier,
    viaLevel: via && fader(l, 'viaAmount', { horizontal: true, length: 44 }),
    scale: choice(l, 'scale', { arrows: false }),
    curve: plot(l),
    follow: !part(l.to) && !motionTargets.includes(get(l.to).kind) && sharedFollow(l)
  }
}

function routeControls(l, visit, visitVia = visit) {
  const src = getSource(l.from)
  return {
    ...responseControls(l, visitVia),
    input: source(src, 'source', src.name, () => visit(src.id)),
    depth: number(l, 'amount', { format: signedDepth(l) }),
    amount: knob(l, 'amount', '', { accent: 'var(--ink)' }),
    options: routeOptions(l, visit)
  }
}

export {
  connect,
  pasteResponse,
  sourceChoices,
  quickSources,
  responseControls,
  routeControls,
  routeOptions,
  routeActions,
  signedDepth
}
