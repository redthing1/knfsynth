import { audioLinks, canDrive, isAudioDriver, isOscillator } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { cmd, div, gap, row, short, span } from '../fabric/elements.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { symbol } from '../fabric/symbols.js'
import { incoming } from '../model/patch.js'
import { feedChoice } from '../model/choices.js'
import { remove } from '../model/compose.js'
import { acceptsDriver, connected, inputUnits, wiresAt } from '../model/oscillators.js'
import { audibleItem } from '../workspace/audition.js'
import { editor, compactName, get, part, val } from '../workspace/context.js'
import { level, power } from '../workspace/controls.js'
import { hasTaps, tapAction, tapPicker } from '../workspace/mod_tap.js'
import { linkMode, linkName, modPath, modTargets } from '../workspace/driver.js'
import { tap } from '../workspace/listening.js'
import { listenLabel } from '../workspace/listen_path.js'
import { live } from '../workspace/live.js'
import { modInsert } from '../workspace/insert_actions.js'
import { moduleMenu } from '../workspace/module_items.js'
import { pickerButton } from '../workspace/module_picker.js'
import { editInput, follow, open } from '../workspace/navigation.js'
import { addTarget, modesFor, wirePicker } from '../workspace/wire_picker.js'
import { pair } from './operators.js'
import { wireDisplay } from './waveform.js'

function type(wire, from, to) {
  const s = editor.session
  const list = () => {
    const amount = s.param(wire, 'depth')
    const items = modesFor(from).map(({ name, index: i }) => {
      const item = audibleItem(name, () => feedChoice(s, from, to, { mode: i, move: wire }))
      item.current = val(wire, 'link') === i
      item.hint = amount.secondary(amount.value, inputUnits(i)) || amount.format()
      return item
    })
    if (s.local && s.has(wire, 'link')) {
      const base = audioLinks[wire.link].name
      items.push(cmd('Use shared ' + base, () => s.clearLocal(wire, 'link')))
    }
    return items
  }
  const name = 'Connection · ' + compactName(wire)
  const button = moduleMenu(name, list, '…', 'key wire-type')
  button.disabled = !connected(wire, from, to)
  return live(button, (n) => {
    const mode = linkMode(wire)
    if (n.textContent === mode.short) return
    n.textContent = mode.short
    n.title = name + ' · ' + mode.name
  })
}

function commands(wire, from, to) {
  const s = editor.session
  const list = []
  if (connected(wire, from, to)) {
    list.push(cmd('Edit together', () => pair(wire)))
    const tap = tapAction(wire)
    if (tap) list.push(tap)
    for (const fx of from.modFx || []) list.push(cmd('Edit ' + fx.name, () => open(fx.id)))
  }
  if (isOscillator(to))
    list.push(cmd('Change input…', (anchor) => wirePicker(anchor, to, true, wire)))
  if (canDrive(from))
    list.push(cmd('Change target…', (anchor) => wirePicker(anchor, from, false, wire)))
  if (to) list.push(cmd('Disconnect', () => feedChoice(s, from, null, { move: wire }).commit()))
  list.push(cmd('Remove connection', () => s.edit('Remove connection', (p) => remove(p, wire))))
  return list
}

function processing(source) {
  const effects = source.modFx
  if (!effects?.length) return modInsert(source)
  const path = effects.map(compactName).join(' › ')
  const last = effects.at(-1)
  const [target] = modTargets(source, last)
  const show = () => (target ? editInput(target.id) : open(last.id))
  return listenLabel(short(source.name + ' › ' + path, path, show, 'key mod-slot'), last)
}

function endpoint(m, wire, node, input) {
  if (node === m) return listenLabel(span('wire-self', compactName(m)), m)
  const text = node ? compactName(node) : '+ Target'
  const name = node ? (input ? 'Input · ' : 'Target · ') + node.name : 'Connect ' + m.name
  const button = pickerButton(
    name,
    [span('', text), symbol('down')],
    (anchor) => wirePicker(anchor, m, input, wire),
    'key wire-node'
  )
  return listenLabel(button, node)
}

function addLink(m) {
  if (isAudioDriver(m)) return addTarget(m)
  return menu(
    'Add connection',
    () => [
      cmd('Input to ' + m.name, (anchor) => wirePicker(anchor, m, true)),
      cmd('Target of ' + m.name, (anchor) => wirePicker(anchor, m, false))
    ],
    '+ Link',
    'key wire-add'
  )
}

function assignments(wire) {
  const count = incoming(editor.session.p, wire.id, 'depth').length
  const text = count ? count + (count === 1 ? ' route' : ' routes') : '+ Mod'
  return short(
    'Modulate ' + compactName(wire),
    text,
    () => follow({ to: wire.id, key: 'depth' }),
    'key wire-routes'
  )
}

function resume(wire, from, to) {
  const s = editor.session
  if (!isOscillator(to) || !acceptsDriver(s.p, from, wire)) return span('wire-self', 'Parked')
  return short(
    'Use ' + from.name,
    'Connect',
    () => feedChoice(s, from, to, { move: wire }).commit(),
    'key'
  )
}

function connection(m, wire, multiple, add) {
  const from = get(wire.from),
    to = get(wire.to)
  const ready = connected(wire, from, to)
  const sound = ready && !linkMode(wire).clock
  const monitor = modPath(from, wire).at(-1) || from
  const effects =
    sound &&
    (hasTaps(from, wire)
      ? listenLabel(tapPicker(from, wire), monitor)
      : modInsert(from, { text: '+ FX' }))
  const name = 'Edit ' + linkName(wire)
  const options = () => commands(wire, from, to)
  const more = menu(name, options)
  const path = row(
    'wire-path',
    power(wire),
    !ready && to ? resume(wire, from, to) : tap(monitor, ''),
    endpoint(m, wire, from, true),
    effects,
    symbol('right'),
    type(wire, from, to),
    symbol('right'),
    endpoint(m, wire, to, false),
    gap(),
    add,
    more
  )

  const preview = ready && wireDisplay(to, wire, multiple)
  const amount = row(
    'wire-amount',
    level(wire, 'depth', 'wire-depth'),
    preview?.strike,
    assignments(wire)
  )
  const strip = div('audio-wire', path, preview?.plot, amount, preview?.controls)
  strip.dataset.wire = wire.id
  onContext(strip, (target, point) => {
    if (target.closest('[data-control],.setting,.plot,button')) return false
    openCommands(more, name, options(), point)
    return true
  })
  return live(strip, (n) => n.classList.toggle('idle', !val(wire, 'on') || !ready))
}

function empty(m) {
  const input = pickerButton('Add input to ' + m.name, '+ Input', (anchor) =>
    wirePicker(anchor, m, true)
  )
  const target = addTarget(m)
  const processed = m.modFx?.length || modTargets(m).length
  const heading = row(
    'wire-empty',
    input,
    symbol('right'),
    listenLabel(span('wire-self', compactName(m)), m),
    processed ? processing(m) : null,
    symbol('right'),
    target
  )
  return div('module-content wire-body', heading, wireDisplay(m).plot)
}

export function wires(m) {
  const connections = wiresAt(part(m.id), m)
  if (!connections.length) return empty(m)
  const pair = connections.find((wire) => wire.id === editor.view.together?.receiver)
  const links = pair
    ? [pair]
    : connections.sort((a, b) => Number(b.to === m.id) - Number(a.to === m.id))
  const body = div(
    'module-content wire-body',
    links.map((wire, i) => connection(m, wire, links.length > 1, i === 0 && addLink(m)))
  )
  body.reveal = (id) => {
    const item = body.querySelector('[data-wire="' + id + '"]')
    if (item) body.scrollTop = item.offsetTop - (body.clientHeight - item.offsetHeight) / 2
  }
  return body
}
