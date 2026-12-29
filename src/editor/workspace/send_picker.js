import { defs } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { cmd, div, row, span, short, pressed } from '../fabric/elements.js'
import { fmt } from '../fabric/parameter.js'
import { symbol } from '../fabric/symbols.js'
import { chain } from '../model/chain.js'
import { sendChoice, listenLevel, sendOptions } from '../model/choices.js'
import { effectName } from '../model/effect_recipes.js'
import { groups } from '../model/groups.js'
import { audibleItem } from './audition.js'
import { editor, get, part, partName, sourceName, strokeLabel, val } from './context.js'
import { segments } from './controls.js'
import { editGroup } from './group_picker.js'
import { say } from './messages.js'
import { effectList, showPicker } from './module_picker.js'
import { open } from './navigation.js'
import { sendInputs } from './ports.js'

function sendLevel(parts, lane, input, moving) {
  const levels = new Set(
    parts.map((b) => {
      const send = moving || (lane && groups.feed(b, lane, input))
      if (send && !val(send, 'on')) return 'Off'
      const level = send ? val(send, 'level') : defs.feed.level.initial
      return fmt(level) + '%'
    })
  )
  return levels.size === 1 ? [...levels][0] : 'Mixed'
}

function destinations(p, parts, input, moving) {
  const targets = []
  for (const lane of groups.targets(p)) {
    const eligible = parts.filter((b) =>
      moving ? groups.accepts(b, lane, input, moving) : input.from || b.output !== lane.id
    )
    if (eligible.length) targets.push({ lane, parts: eligible, input })
  }
  for (const effect of sendOptions(p)) targets.push({ effect, parts, input })
  return targets
}

export function chooseSend(anchor, parts, input = {}) {
  picker(anchor, parts, { input })
}

export function editSend(anchor, send, end = 'from') {
  picker(anchor, [part(send.id)], { moving: send, end })
}

// Adding chooses a destination for a given tap. Editing keeps one end
// fixed and auditions replacements for the other without making a copy.
function picker(anchor, parts, { moving, end, input = moving }) {
  const s = editor.session
  const b = parts.length === 1 && parts[0]
  const name = b ? partName(b) : parts.length + ' parts'
  const local = s.local && parts.some((part) => s.applies(part))
  const scope = moving ? (b.pad ? ' · both strokes' : '') : local ? ' · ' + strokeLabel(s) : ''
  const title = span('fx-owner', (moving ? 'Edit · ' : '') + name + scope)
  const source = span('fx-owner')
  const amount = span('send-amount')
  const destination = span('fx-slot')
  const output = span('fx-neighbour')
  const sends = effectList(moving ? 'Edit send' : 'Send to', show)
  let wet = listenLevel(s, moving) != null

  function show(item, playing) {
    if (!item) return
    source.textContent = item.source || sourceName(input) || 'Part out'
    source.title = source.textContent
    const override = wet && item.listenLevel != null
    const level = item.listenLevel ? fmt(item.listenLevel) + '%' : 'Mod'
    amount.textContent = item.level || ''
    if (override) amount.append(symbol('headphones'), level)
    amount.title = override ? 'While listening only · ' + level : ''
    amount.append(' ↗')
    destination.textContent = item.returnName || item.name
    destination.title = destination.textContent
    source.classList.toggle('listening', playing && end === 'from')
    destination.classList.toggle('listening', playing && end !== 'from')
    output.textContent = item.next ? '› ' + item.next : ''
    output.title = item.next || ''
  }
  const hear = segments('Listen to', ['Mix', 'Return'], wet ? 'Return' : 'Mix', (mode) => {
    wet = mode === 'Return'
    sends.refresh()
  })

  function choose({ lane, effect, parts, input, name, hint }, icon = '') {
    const choice = sendChoice(s, parts, input, { lane, effect, moving })
    const returnName = lane?.name || effectName(effect)
    const item = audibleItem(
      name || returnName,
      () => ({ ...choice, hear: () => choice.hear(wet) }),
      (send) => open(effect && !moving ? get(send.to).fx[0].id : send.id)
    )
    const next = lane && s.p.bus[chain.locate(s.p, lane).index + 1]
    return {
      ...item,
      source: name,
      listenLevel: choice.listenLevel,
      returnName,
      current: choice.current,
      icon,
      help: effect ? 'New ' + returnName + ' return' : lane.fx.map((m) => m.name).join(' › '),
      hint: name ? hint : lane?.fx[0]?.name,
      effect: name ? input : lane?.id || returnName,
      level: sendLevel(parts, lane, input, moving),
      next: (next || s.p.main).name
    }
  }

  function returns(candidate) {
    const options = destinations(s.p, parts, candidate, moving)
    const custom = !moving && groups.returnSlots(s.p) >= 0
    if (!options.length && !custom) return false
    input = candidate
    // A plus distinguishes a new return only when some already exist.
    const add = options.some((o) => o.lane) ? 'plus' : ''
    const items = options.map((o) => choose(o, o.effect ? add : ''))
    if (custom) {
      const route = input.from ? { taps: [{ part: b, input }] } : { copies: parts }
      items.push(cmd('Custom return…', () => editGroup(null, { ...route, end: true }), add))
    }
    const firstNew = items.find((o) => o.icon)
    if (firstNew) firstNew.separate = true
    sends.replace(items)
    return true
  }

  function inputs() {
    return sendInputs(b).map(({ name, hint, input: candidate }) => ({
      ...cmd(name, () => {
        if (!returns(candidate)) say('No free returns')
      }),
      hint,
      current: input.from === candidate.from && input.outlet === candidate.outlet
    }))
  }

  function browse(side) {
    if (end === side && sends.list.isConnected) return
    end = side
    pressed(from, end === 'from')
    pressed(to, end === 'to')
    if (end === 'to') return returns(moving)
    const lane = get(moving.to)
    const options = sendInputs(b)
      .filter(({ input }) => groups.accepts(b, lane, input, moving))
      .map((tap) => choose({ ...tap, lane, parts }))
    sends.replace(options)
  }

  let from = source,
    to = destination
  if (moving) {
    from = short('Change send input', source, () => browse('from'), 'key fx-path')
    to = short('Change return', destination, () => browse('to'), 'key fx-path')
    browse(end)
  } else {
    if (!returns(input)) return say('No free returns')
    if (b) {
      from = menu('Send from', inputs, source, 'key fx-path')
      from.append(symbol('down'))
    }
  }
  const header = div(
    'fx-header send-picker',
    row('add-as', title, row('hear-as', symbol('headphones'), hear)),
    row('fx-route', from, amount, to, output)
  )
  showPicker(anchor, title.textContent, header, sends.list)
}
