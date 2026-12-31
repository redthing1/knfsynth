import { limits } from '../../knf/patch/catalog.js'
import { contact } from '../model/contact.js'
import { positions } from '../model/contact_surface.js'
import { dustRun } from '../model/dust.js'
import { get, tempo, val, waveSettings } from '../workspace/context.js'
import { contactShapes, performance, points, raking } from './contact/state.js'

export function strikes(m, count = limits.contacts) {
  return handStrikes(get(m.triggerFrom), count, m)
}

// One resting pass of the hand, in playing order. Timed hits use ms.
// A rake has no fixed speed, so its marks follow the direction of travel.
export function handStrikes(hand, count, receiver) {
  if (hand?.kind === 'dust') return dustRun(waveSettings(hand), tempo(), 0, count)
  if (hand?.kind !== 'contact') return []
  const model = performance(hand)
  const rows = contactShapes(hand, model)
  const rake = raking(hand)
  const taps = points(hand)
  if (rake) {
    const way = val(hand, 'direction')
    const direction = receiver ? val(receiver, 'direction') : 0
    if (way && direction && way !== direction) return []
    const places = positions(taps)
    const back = (way || direction) === 2
    rows.forEach((row, i) => (row.at = back ? 100 - places[i] : places[i]))
  }
  return contact.order(rows, rake ? 0 : model.rate / 1000).map((i) => ({
    index: i,
    at: rows[i].at,
    level: rows[i].level,
    name: taps[i].name
  }))
}
