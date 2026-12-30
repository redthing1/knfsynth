import { audioLinks, canDrive } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { cmd, div, row, short, span } from '../fabric/elements.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { feedChoice } from '../model/choices.js'
import { remove } from '../model/compose.js'
import { inputUnits, wiresAt } from '../model/oscillators.js'
import { audibleItem } from '../workspace/audition.js'
import { editor, compactName, get, part, val } from '../workspace/context.js'
import { level, power } from '../workspace/controls.js'
import { hasTaps, tapAction, tapPicker } from '../workspace/mod_tap.js'
import { linkMode, modTargets } from '../workspace/driver.js'
import { live } from '../workspace/live.js'
import { modInsert } from '../workspace/insert_actions.js'
import { pickerButton } from '../workspace/module_picker.js'
import { editInput, open } from '../workspace/navigation.js'
import { wirePicker } from '../workspace/wire_picker.js'
import { pair } from './operators.js'
import { wireDisplay } from './waveform.js'

function type(wire, from, to, inline) {
  const s = editor.session
  const list = () => {
    const amount = s.param(wire, 'depth')
    const items = audioLinks.map(({ name }, i) => {
      const item = audibleItem(name, () => feedChoice(s, from, to, i, wire))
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
  const button = menu(name, list, '→', 'key wire-type')
  button.disabled = !canDrive(from) || !canDrive(to)
  return live(button, (n) => {
    const mode = inline ? linkMode(wire) : audioLinks[val(wire, 'link')]
    const label = mode.short + ' →'
    n.classList.toggle('divided', inline && !!mode.clock && val(wire, 'every') > 1)
    if (n.textContent === label) return
    n.textContent = label
    n.title = name + ' · ' + mode.name
  })
}

function commands(wire, from, to) {
  const s = editor.session
  const list = []
  if (canDrive(from) && canDrive(to)) {
    list.push(cmd('Edit together', () => pair(wire)))
    const tap = tapAction(wire)
    if (tap) list.push(tap)
  }
  if (canDrive(to)) list.push(cmd('Change input…', (anchor) => wirePicker(anchor, to, true, wire)))
  if (canDrive(from))
    list.push(cmd('Change target…', (anchor) => wirePicker(anchor, from, false, wire)))
  if (to) list.push(cmd('Disconnect', () => feedChoice(s, from, null, undefined, wire).commit()))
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
  const button = short(source.name + ' › ' + path, path, show, 'key mod-slot')
  button.dataset.listen = last.id
  return button
}

function tap(m, wire, from, to) {
  if (!canDrive(from) || !canDrive(to) || linkMode(wire).clock) return
  if (hasTaps(from, wire)) return tapPicker(from, wire)
  if (m === to) return modInsert(from, { text: '+ FX' })
}

function connection(m, wire, inline) {
  const from = get(wire.from),
    to = get(wire.to)
  const endpoint = (node) => {
    if (node === m) return span('wire-self', compactName(m))
    if (!node)
      return pickerButton(
        'Connect ' + from.name,
        '+ Target',
        (anchor) => wirePicker(anchor, from, false, wire),
        'key wire-node'
      )
    return short('Open ' + node.name, compactName(node), () => open(node.id), 'flat wire-node')
  }
  const name = 'Edit ' + compactName(wire)
  const options = () => commands(wire, from, to)
  const more = menu(name, options)
  const preview = inline && canDrive(from) && canDrive(to) && wireDisplay(to, wire, true)
  const strip = div(
    'audio-wire',
    power(wire),
    endpoint(from),
    tap(m, wire, from, to),
    type(wire, from, to, inline),
    endpoint(to),
    inline && (preview?.plot || span('')),
    level(wire, 'depth', 'wire-depth'),
    more,
    preview?.controls
  )
  strip.dataset.wire = wire.id
  onContext(strip, (target, point) => {
    if (target.closest('[data-control],.setting,.plot')) return false
    openCommands(more, name, options(), point)
    return true
  })
  return live(strip, (n) =>
    n.classList.toggle('idle', !val(wire, 'on') || !canDrive(to) || !canDrive(from))
  )
}

export function wires(m) {
  const connections = wiresAt(part(m.id), m)
  const pair = connections.find((wire) => wire.id === editor.view.together?.receiver)
  const links = pair
    ? [pair]
    : connections.sort((a, b) => Number(b.to === m.id) - Number(a.to === m.id))
  const input = pickerButton('Add input to ' + m.name, '+ Input', (anchor) =>
    wirePicker(anchor, m, true)
  )
  const target = pickerButton('Add target of ' + m.name, '+ Target', (anchor) =>
    wirePicker(anchor, m, false)
  )
  const processed = m.modFx?.length || modTargets(m).length
  const heading = row(
    'wire-add',
    input,
    span('connector', '→'),
    span('wire-owner', compactName(m)),
    processed ? processing(m) : null,
    span('connector', '→'),
    target
  )
  const routes = div(
    'wire-list',
    links.map((w) => connection(m, w, links.length > 1))
  )
  const wire = links.length === 1 ? links[0] : null
  const targetTone = wire && canDrive(get(wire.from)) && get(wire.to)
  const display = links.length
    ? canDrive(targetTone) && wireDisplay(targetTone, wire)
    : wireDisplay(m)
  const body = div(
    'module-content wire-body',
    heading,
    links.length > 0 && routes,
    display?.plot,
    display?.controls
  )
  body.reveal = (id) => {
    const item = routes.querySelector('[data-wire="' + id + '"]')
    if (item) routes.scrollTop = item.offsetTop - (routes.clientHeight - item.offsetHeight) / 2
  }
  return body
}
