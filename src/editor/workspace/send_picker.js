import { defs, labels, stereoEffects } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { cmd, div, row, span } from '../fabric/elements.js'
import { fmt } from '../fabric/parameter.js'
import { symbol } from '../fabric/symbols.js'
import { chain } from '../model/chain.js'
import { sendChoice } from '../model/choices.js'
import { groups } from '../model/groups.js'
import { audibleItem } from './audition.js'
import { editor, get, partName, sourceName, strokeLabel, val } from './context.js'
import { segments } from './controls.js'
import { editGroup } from './group_picker.js'
import { say } from './messages.js'
import { effectList, showPicker } from './module_picker.js'
import { open } from './navigation.js'
import { sendInputs } from './ports.js'

function sendLevel(parts, lane, input) {
  const levels = new Set(
    parts.map((b) => {
      const send = lane && groups.feed(b, lane, input)
      if (send && !val(send, 'on')) return 'Off'
      const level = send ? val(send, 'level') : defs.feed.level.initial
      return fmt(level) + '%'
    })
  )
  return levels.size === 1 ? [...levels][0] : 'Mixed'
}

function destinations(p, parts, input) {
  const targets = []
  for (const lane of groups.targets(p)) {
    const eligible = parts.filter((b) => input.from || b.output !== lane.id)
    if (eligible.length) targets.push({ lane, parts: eligible })
  }
  if (groups.canAdd(p, 1, groups.returnStage(p)))
    for (const kind of stereoEffects) targets.push({ kind, parts })
  return targets
}

export function chooseSend(anchor, parts, input = {}) {
  const s = editor.session
  const b = parts.length === 1 && parts[0]
  const name = b ? partName(b) : parts.length + ' parts'
  const local = s.local && parts.some((part) => s.applies(part))
  const title = span('fx-owner', name + (local ? ' · ' + strokeLabel(s) : ''))
  const source = span('fx-owner')
  const amount = span('send-amount')
  const destination = span('fx-slot')
  const output = span('fx-neighbour')
  const sends = effectList('Send to', show)
  let wet = false

  function show(item, playing) {
    if (!item) return
    amount.textContent = (item.level ? item.level + ' ' : '') + '↗'
    destination.textContent = item.name
    destination.title = destination.textContent
    destination.classList.toggle('listening', !!playing)
    output.textContent = item.next ? '› ' + item.next : ''
    output.title = item.next || ''
  }
  const hear = segments('Listen to', ['Mix', 'Return'], 'Mix', (mode) => {
    wet = mode === 'Return'
    sends.refresh()
  })

  function choose({ lane, kind, parts }) {
    const choice = sendChoice(s, parts, input, { lane, kind })
    const name = lane?.name || labels[kind]
    const item = audibleItem(
      name,
      () => ({ ...choice, hear: () => choice.hear(wet) }),
      (send) => open(kind ? get(send.to).fx[0].id : send.id)
    )
    const next = lane && s.p.bus[chain.locate(s.p, lane).index + 1]
    return {
      ...item,
      current: choice.current,
      icon: kind ? 'plus' : '',
      help: kind ? 'New ' + name + ' return' : lane.fx.map((m) => m.name).join(' › '),
      hint: lane?.fx[0]?.name,
      effect: lane?.id || kind,
      level: sendLevel(parts, lane, input),
      next: (next || s.p.main).name
    }
  }

  function build(candidate) {
    const options = destinations(s.p, parts, candidate)
    const canAdd = groups.canAdd(s.p, 0, groups.returnStage(s.p))
    if (!options.length && !canAdd) return false

    input = candidate
    source.textContent = sourceName(input) || 'Part out'
    const items = options.map(choose)
    const firstNew = items.find((o) => o.icon)
    if (firstNew) firstNew.separate = true
    if (canAdd) {
      const route = input.from ? { taps: [{ part: b, input }] } : { copies: parts }
      items.push(cmd('Custom return…', () => editGroup(null, { ...route, end: true }), 'plus'))
    }

    sends.replace(items)
    return true
  }

  function inputs() {
    return sendInputs(b).map(({ name, hint, input: candidate }) => ({
      ...cmd(name, () => {
        if (!build(candidate)) say('No free returns')
      }),
      hint,
      current: input.from === candidate.from && input.outlet === candidate.outlet
    }))
  }

  if (!build(input)) return say('No free returns')
  const from = b ? menu('Send from', inputs, source, 'key fx-path') : source
  if (b) from.append(symbol('down'))
  const header = div(
    'fx-header send-picker',
    row('add-as', title, row('hear-as', symbol('headphones'), hear)),
    row('fx-route', from, amount, destination, output)
  )
  showPicker(anchor, 'Send from ' + name, header, sends.list)
}
