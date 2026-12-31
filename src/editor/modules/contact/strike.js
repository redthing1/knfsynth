import { math } from '../../../host/wasm/module.js'
import { menu } from '../../fabric/controls.js'
import { cmd, mark, span } from '../../fabric/elements.js'
import { ms } from '../../fabric/parameter.js'
import { symbol } from '../../fabric/symbols.js'
import { contact } from '../../model/contact.js'
import { contactOwner, get, val } from '../../workspace/context.js'
import {
  index,
  listenContacts,
  name,
  contactShapes,
  performance,
  points,
  select,
  selected
} from './state.js'

// The scope uses the same selection as the contact drawing and the grain strip.
// Leave the actual strike times alone for playback and capture.
export function strikeScope(plot, wire) {
  const source = get(wire.from)
  const hand = contactOwner(source)
  // Rake uses each contact’s time as its place on the surface.
  if (!hand || val(hand, 'clock')) return

  const label = span('tap-name')
  let latest
  function choices() {
    const hits = contactShapes(hand, performance(hand, latest))
    const group = selected(hand)
    const list = hits.map(({ at }, i) => ({
      ...cmd(name(hand, i), () => select(hand, i)),
      hint: ms(at),
      current: group.length === 1 && group[0] === i
    }))
    if (list.length > 1)
      list.unshift({
        ...cmd('All contacts', () => select(hand, index(hand), 'all')),
        current: group.length === list.length
      })
    return list
  }
  const button = menu('Show attack · ' + hand.name, choices, label, 'key strike-select')
  button.append(symbol('down'))
  mark(plot, plot.title + ' · M to hear each strike')
  listenContacts(plot, hand, source, (x) =>
    Math.min(points(hand).length - 1, Math.floor(x * points(hand).length))
  )

  let group, drawing, first, every
  function project(frame, info, edited) {
    const input = frame.inputs.find((m) => m.id === hand.id)
    if (!input) return
    latest = info
    const player = source === hand ? null : frame.inputs.find((m) => m.id === source.id)
    const indices = selected(hand)
    if (edited || group !== indices || first !== player?.first || every !== player?.every) {
      group = indices
      first = player?.first
      every = player?.every
      const scale =
        player && math.contact(input, input.contacts[0], frame.key, frame.duration, frame.rate).time
      drawing = contact.atStrike(input.contacts, indices, player, (scale * frame.rate) / 1000)
      const text = group.length === 1 ? name(hand) : group.length + ' hits'
      if (label.textContent !== text) label.textContent = text
      button.setAttribute('aria-label', 'Show attack · ' + text)
      button.hidden = input.contacts.length < 2
    }
    input.contacts = drawing
    if (player) player.first = player.every = 1
  }
  return { button, project }
}
