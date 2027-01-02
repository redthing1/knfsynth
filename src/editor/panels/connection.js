import { openCommands } from '../fabric/menu.js'
import { defs, labels, motionProcessors, scansContour } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { span, row, marker, $, short, cmd } from '../fabric/elements.js'
import { canvas, curve } from '../fabric/plot.js'
import { copyResponse as patchCopyResponse, remove } from '../model/compose.js'
import { connectionChoice, responseChoice, scalingChoice } from '../model/choices.js'
import { hitStrength } from '../model/hit_choices.js'
import { controlJoins } from '../model/control_path.js'
import { transfer, offered, available } from '../model/assignment.js'
import { blockedSources, separate, upstream } from '../model/movements.js'
import {
  destinations as patchDestinations,
  followsChord,
  paths,
  signals,
  read,
  spec
} from '../model/patch.js'
import { scoped } from '../workspace/commands.js'
import { acceptChoice, audibleItem } from '../workspace/audition.js'
import { compareItems, inspectCandidates } from '../workspace/model_comparison.js'
import {
  compactName,
  get,
  getSource,
  targetPad,
  val,
  param,
  color,
  editor,
  strokeLabel,
  clipboard
} from '../workspace/context.js'
import { knob, number, fader, choice, source, drag } from '../workspace/controls.js'
import { live, motion } from '../workspace/live.js'
import { editInput, follow, groupTargets, inputPair } from '../workspace/navigation.js'
import { chooseBlend, chooseMovement } from '../workspace/modulation_picker.js'
import { previewRow } from '../workspace/motion_clipboard.js'
import { pickerButton } from '../workspace/module_picker.js'
import { say } from '../workspace/messages.js'
import { targetPath } from './route_target.js'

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

export function separateSource(link, end = 'from', visit) {
  const { session, view } = editor
  const source = get(link[end])
  const field = spec(session.p, get(link.to), link.key).name
  return cmd('Give ' + field + ' its own ' + source.name, () => {
    const { from, mode } = view.follow
    const here = from === source.id && mode !== 'Voices' && mode !== 'Hits'
    const copy = session.edit(
      'Separate ' + source.name,
      (p) => {
        const node = separate(p, source)
        link[end] = node.id
        return node
      },
      {
        select(node) {
          if (here) {
            view.follow = { from: node.id }
            view.route = link.id
          }
        }
      }
    )
    if (!here && view.follow.to === link.to) visit?.(copy.id)
  })
}

function showMovement(l, visit, node) {
  if (visit) visit(node.id, node.kind)
  else follow({ from: node.id }, l.id)
}

export function responseAction(l, visit, kind = 'contour', drawing) {
  const from = getSource(l.from)
  if (from.on === 0 || (kind === 'contour' && scansContour(from))) return
  const name = drawing
    ? 'Shape with ' + drawing.name
    : kind === 'contour'
      ? 'Draw response'
      : labels[kind]
  const make = () => {
    const edit = responseChoice(editor.session, l, name, kind, drawing)
    return drawing && kind === 'steps' ? previewRow(edit, l.id) : edit
  }
  const show = (node) => showMovement(l, visit, node)
  return drawing ? audibleItem(name, make, show) : cmd(name, () => acceptChoice(make, show))
}

function routeActions(l, visit) {
  const from = getSource(l.from)
  const path = inputPair(l.id)
  const nodes = path && groupTargets(path.paths).ids
  const actions = []
  for (const end of ['from', 'via']) {
    const source = getSource(l[end])
    if (source && source.kind !== 'input' && paths(editor.session.p, source.id).length > 1)
      actions.push(...scoped([separateSource(l, end, visit)], false))
  }
  if (nodes?.length > 1) {
    const edit = cmd('Edit together', () => editInput(l.id))
    const joins = controlJoins(editor.session, path, nodes)
    const sequence = nodes
      .map((id, i) => (i ? joins[i - 1] + ' ' : '') + compactName(get(id)))
      .join(' ')
    edit.hint = joins.includes('') || sequence.length > 32 ? nodes.length + ' editors' : sequence
    actions.push(edit)
  }
  const { shape, source } = clipboard.motion ?? {}
  const list = [
    responseAction(l, visit),
    shape
      ? responseAction(l, visit, 'steps', shape)
      : source?.kind === 'contour' && responseAction(l, visit, 'contour', source),
    from.on !== 0 &&
      cmd('Blend with…', (anchor) => {
        const others = availableSources(l.to).filter((m) => m.id !== from.id && m.on !== 0)
        chooseBlend(anchor, l, others, (node) => showMovement(l, visit, node))
      }),
    ...motionProcessors.map((kind) => responseAction(l, visit, kind))
  ].filter(Boolean)
  list.push(
    cmd('Remove assignment', () => editor.session.edit('Remove assignment', (p) => remove(p, l)))
  )
  return [...actions, cmd('Copy response', () => copyResponse(l)), ...scoped(list, false)]
}

function connected({ link, state }) {
  const s = editor.session
  const local = s.scopeFor(link)
  const stroke = local && strokeLabel(s)
  const message = { added: 'Connected', enabled: 'Enabled', existing: 'Already connected' }
  if (stroke || state !== 'added') say(message[state] + (stroke ? ' · ' + stroke : ''))
  return link
}

function connect(from, to, key) {
  return connected(editor.session.connect(from, to, key))
}

function connectionItem(name, from, { to, key }, select) {
  const choice = connectionChoice(editor.session, from, to, key)
  const item = audibleItem(
    name,
    () => choice,
    (result) => {
      select(result.state === 'existing' ? result.link : connected(result))
    }
  )
  return choice.current ? { ...item, current: true, hint: 'Edit' } : item
}

export function sources() {
  const { p } = editor.session
  const stacked = p.parts.some((b) =>
    b.pad ? ['A', 'B'].some((side) => read(p, b, 'stack', b.pad + side) > 1) : b.stack > 1
  )
  return signals(p).filter((m) => m.id !== 'stackIndex' || stacked || paths(p, m.id).length)
}

export function targetMenu(from, name, select) {
  return menu(
    'Assign ' + name,
    () => destinations(from, select),
    ['+', span('', 'Target')],
    'key add-target'
  )
}

function destinations(from, select) {
  const { session: s } = editor
  const blocked = upstream(s.p, [from])
  const nearby = [],
    rest = []
  for (const m of patchDestinations(s.p)) {
    if (blocked.has(m.id) || (from === 'stackIndex' && blockedSources(s.p, m).has(from))) continue
    const fields = offered(s, m).filter((key) => defs[m.kind][key].span && available(s, m, key))
    if (!fields.length) continue
    const name = targetPath(m)
    const items = s.kit && targetPad(m.id) === s.pad ? nearby : rest
    items.push(
      cmd(name, (anchor) => openCommands(anchor, name, targetChoices(from, m, fields, select)))
    )
  }
  return [...nearby, ...rest]
}

function targetChoices(from, target, keys, select) {
  const fields = defs[target.kind]
  return compareItems(
    keys.map((key) => connectionItem(fields[key].name, from, { to: target.id, key }, select))
  )
}

function availableSources(to) {
  const blocked = blockedSources(editor.session.p, get(to))
  return sources().filter((m) => !blocked.has(m.id))
}

function sourceChoices(target, select) {
  const existing = availableSources(target.to).map((m) =>
    connectionItem(m.name, m.id, target, select)
  )
  const create = cmd('New source…', (anchor) => chooseMovement(anchor, target, select))
  return compareItems([create, ...existing])
}

function quickSources(target, select) {
  const sources = availableSources(target.to)
  const inspect = inspectCandidates(
    sources.map((m) => m.id),
    (from) => connectionChoice(editor.session, from, target.to, target.key).hear()
  )
  const buttons = sources.map((m, i) => {
    const choose = () => select(connect(m.id, target.to, target.key))
    const button = short('Connect ' + m.name, m.name, choose, 'key')
    inspect(button, i)
    button.prepend(marker(color(m)))
    return button
  })
  return row(
    'quick-sources',
    pickerButton('New source', '+ New', (anchor) => chooseMovement(anchor, target, select)),
    buttons
  )
}

function plotRoute(m, track = false) {
  const via = getSource(m.via)
  const hint = via ? ' · dashed at minimum ' + via.name : ''
  const g = canvas('Drag the response curve' + hint, 'route-curve')
  const faint = via && g.trace('base-line')
  const trace = g.trace()
  const y = (x, bipolar) => (bipolar ? 0.5 - x * 0.42 : 0.92 - x * 0.84)
  let response
  const point = track && g.handle('', 'response-point')
  const hand = track && getSource(m.from)
  function rest() {
    if (
      hand.kind !== 'macro' ||
      !val(m, 'on') ||
      !response ||
      response.minimum !== response.maximum
    )
      return point(-1, 0)
    const x = val(hand, 'value') / 100
    point(x, y(response.at(x, response.maximum), response.bipolar))
  }
  if (point) {
    point(-1, 0)
    const scope = editor.session.scopeFor(m)
    motion(g, (info) => {
      const input = m.from === 'pressure' ? info.notePressure : info.x?.[m.from]
      const amount = val(m, 'amount')
      const value = info.contributions?.[m.id]
      if (
        !response ||
        input == null ||
        value == null ||
        !amount ||
        !val(m, 'on') ||
        (scope && scope !== info.scope)
      )
        return rest()
      point(response.signed ? (input + 1) / 2 : input, y(value / amount, response.bipolar))
    })
  }
  live(g, () => {
    response = transfer(editor.session, m)
    const { minimum, maximum, signed, bipolar, at } = response
    const line = (level) => curve(75, (t) => y(at(signed ? 2 * t - 1 : t, level), bipolar))
    trace(line(maximum))
    if (via) faint(minimum === maximum ? '' : line(minimum))
    if (point) rest()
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
  const via = getSource(l.via)
  const sources = availableSources(l.to)
  const strength = hitStrength(editor.session, l)
  const choose = (factor, multiply) => scalingChoice(editor.session, l, factor, multiply)
  const followProduct = (product) => visit(product.id)
  function item({ name, id, create }, multiply = false) {
    const option = audibleItem(
      name,
      () => choose(create ?? id, multiply),
      multiply ? followProduct : undefined
    )
    if (create) option.hint = strength.hand.name
    else if (id === strength?.existing?.id) option.hint = 'Hit strength'
    return option
  }

  if (strength?.create) sources.unshift({ name: 'Hit strength', create: strength.create })
  const off = item({ name: 'No scaling', id: '' })
  const others = sources.filter((m) => !m.id || m.id !== l.via).map((m) => item(m))
  if (!via) return compareItems(scoped([{ ...off, current: true }, ...others], false))

  const more = cmd('Multiply by…', (anchor) =>
    openCommands(
      anchor,
      via.name + ' ×',
      compareItems([
        cmd('New macro', () => acceptChoice(() => choose('', true), followProduct)),
        ...sources.map((m) => item(m, true))
      ])
    )
  )
  return compareItems([
    { ...item(via), current: true, hint: 'Edit', action: () => visit(via.id) },
    ...scoped([off, more, ...others], false)
  ])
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

function scaling(l, visit) {
  const via = getSource(l.via)
  return menu(
    'Scale this connection with another source',
    () => viaChoices(l, visit),
    via ? '× ' + via.name : 'Scale by…',
    'key via'
  )
}

function responseControls(l, visit, plot = plotRoute) {
  return {
    multiplier: scaling(l, visit),
    viaLevel: l.via && fader(l, 'viaAmount', { horizontal: true, length: 44 }),
    scale: choice(l, 'scale', { arrows: false }),
    curve: plot(l),
    follow: followsChord(editor.session.p, get(l.to)) && sharedFollow(l)
  }
}

function routeControls(l, visit, { visitVia = visit, focused = false } = {}) {
  const src = getSource(l.from)
  return {
    ...responseControls(l, visitVia, (link) => plotRoute(link, focused)),
    input: source(src, 'source', src.name, () => visit(src.id)),
    depth: number(l, 'amount', { format: signedDepth(l) }),
    amount: focused
      ? fader(l, 'amount', { horizontal: true })
      : knob(l, 'amount', '', { accent: 'var(--ink)' }),
    options: routeOptions(l, visit)
  }
}

export {
  connect,
  pasteResponse,
  sourceChoices,
  quickSources,
  plotRoute,
  responseControls,
  routeControls,
  routeOptions,
  routeActions,
  signedDepth
}
