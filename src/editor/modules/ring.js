import { cmd } from '../fabric/elements.js'
import { freq, ms } from '../fabric/parameter.js'
import { drawingChoice, listenAlone } from '../model/choices.js'
import { audibleItem, audition } from '../workspace/audition.js'
import { clipboard, editor } from '../workspace/context.js'
import { say } from '../workspace/messages.js'

export const ringLabel = (r) => freq(r.frequency) + ' · ' + ms(r.duration)

function sameRing(a, b) {
  return (
    Math.abs(a.frequency - b.frequency) < 1e-8 &&
    Math.abs(a.duration - b.duration) < 1e-8 &&
    a.level === b.level
  )
}

export function ringItems(m, i, { read, place, choose, frame }) {
  const here = read(i)
  const items = []
  if (here?.level) {
    const copy = cmd('Copy ring', () => {
      clipboard.ring = here
      say(freq(here.frequency) + ' copied')
    })
    copy.hint = ringLabel(here)
    const band = m.kind === 'bank' ? 'partial' : 'mode'
    const hold = frame ? { clock: 3, seek: frame.at * 100, stagger: 0 } : {}
    copy.tool = audition(
      () => ({ ...listenAlone(editor.session, m, hold), band, index: i }),
      (e) => say(e.message),
      'Hear ring alone'
    ).button
    items.push(copy)
  }
  const ring = clipboard.ring
  if (!ring) return items
  const fit = place(ring)
  if (!fit) {
    const item = cmd('Paste ring', () => say('Pitch or duration out of range'))
    item.hint = 'Out of range'
    items.push(item)
  } else {
    const { i: target, ...values } = fit
    const current = target === i ? here : read(target)
    if (current && sameRing(ring, current)) return items
    const title = target === i ? 'Paste ring' : 'Paste on #' + (target + 1)
    const make = () => drawingChoice(editor.session, m, title, values).choice
    const item = audibleItem(title, make, () => choose(target))
    item.hint = ringLabel(ring)
    items.push(item)
  }
  return items
}
