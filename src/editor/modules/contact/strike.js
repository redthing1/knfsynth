import { math } from '../../../host/wasm/module.js'
import { menu } from '../../fabric/controls.js'
import { cmd, mark, span } from '../../fabric/elements.js'
import { fmt, ms } from '../../fabric/parameter.js'
import { symbol } from '../../fabric/symbols.js'
import { contact } from '../../model/contact.js'
import { directStrike, projectStrike } from '../../model/contact_edit.js'
import { positions } from '../../model/contact_surface.js'
import { contactOwner, get } from '../../workspace/context.js'
import {
  index,
  listenContacts,
  name,
  contactShapes,
  performance,
  points,
  raking,
  select,
  selected
} from './state.js'

// The scope uses the same selection as the contact drawing and the grain strip.
// Leave the actual strike times alone for playback and capture.
export function strikeScope(wire, plot) {
  const source = get(wire.from)
  const hand = contactOwner(source)
  if (!hand) return

  let latest, player, button, label
  function hints() {
    if (raking(hand)) return positions(points(hand)).map((x) => fmt(x) + '%')
    const settings = performance(hand, latest)
    const hits = contactShapes(hand, settings)
    const played = player && contact.played(hits, player, settings.rate / 1000)
    return hits.map(({ at }, i) => (played && !played.has(i) ? 'Skipped · ' + ms(at) : ms(at)))
  }
  function choices() {
    const group = selected(hand)
    const list = hints().map((hint, i) => ({
      ...cmd(name(hand, i), () => select(hand, i)),
      hint,
      current: group.length === 1 && group[0] === i
    }))
    if (list.length > 1)
      list.unshift({
        ...cmd('All contacts', () => select(hand, index(hand), 'all')),
        current: group.length === list.length
      })
    return list
  }
  if (plot) {
    label = span('tap-name')
    button = menu('Show attack · ' + hand.name, choices, label, 'key strike-select')
    button.append(symbol('down'))
    mark(plot, plot.title + ' · M to hear a hit')
    listenContacts(plot, hand, source, (x) =>
      Math.min(points(hand).length - 1, Math.floor(x * points(hand).length))
    )
  }

  let group, drawing, timing
  function project(frame, info, edited) {
    const input = frame.inputs.find((m) => m.id === hand.id)
    if (!input) return
    latest = info
    player = source === hand ? null : frame.inputs.find((m) => m.id === source.id)
    const indices = selected(hand)
    const clock = [input.clock, input.spacing, input.stretch, frame.duration, frame.rate]
    if (edited || group !== indices || clock.some((x, i) => x !== timing?.[i])) {
      group = indices
      timing = clock
      if (input.clock) drawing = directStrike(input.contacts, indices, true)
      else {
        const { time } = math.contact(
          input,
          input.contacts[0],
          frame.key,
          frame.duration,
          frame.rate
        )
        drawing = { hand: contact.atStrike(input.contacts, indices, (time * frame.rate) / 1000) }
      }
      if (button) {
        const text = group.length === 1 ? name(hand) : group.length + ' hits'
        if (label.textContent !== text) label.textContent = text
        button.setAttribute('aria-label', 'Show attack · ' + text)
        button.hidden = input.contacts.length < 2
      }
    }
    projectStrike(frame.inputs, input, player, drawing)
  }
  return { button, project }
}
