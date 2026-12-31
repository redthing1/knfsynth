import { contactPoint } from '../../../knf/patch/catalog.js'
import { div, gap, row, span } from '../../fabric/elements.js'
import { freq } from '../../fabric/parameter.js'
import { canvas } from '../../fabric/plot.js'
import { contact } from '../../model/contact.js'
import { shape } from '../../model/contact_group.js'
import { place } from '../../model/contact_surface.js'
import { noteField } from '../../model/notes.js'
import { editor } from '../../workspace/context.js'
import { drag, pair } from '../../workspace/controls.js'
import { live } from '../../workspace/live.js'
import { drawingNumber } from '../drawing.js'
import { noteKeys } from '../note_keys.js'
import { recording } from '../take.js'
import { points, raking, selected, travel } from './state.js'

const { at, rise, decay, level, hz } = contactPoint
const duration = { ...decay, min: rise.min + decay.min, max: at.max + rise.max + decay.max }

// keep unselected bands as references. hold the pitch axis under the pointer.
function bands(m, selection) {
  const plot = canvas('Drag for pitch and gain', 'contact-bands')
  let axis
  const stems = points(m).map(() => ({
    width: plot.trace('contact-width'),
    stem: plot.trace('contact-line'),
    dot: plot.handle()
  }))
  live(plot, () => {
    if (!axis || !plot.hasAttribute('data-active')) {
      const peaks = points(m).map((p) => p.hz)
      const low = Math.min(...peaks)
      const high = Math.max(...peaks)
      axis = { centre: Math.sqrt(low * high), octaves: Math.max(2, Math.log2(high / low) + 1.4) }
    }
    const x = (f) => 360 * (0.5 + Math.log2(Math.max(1, f) / axis.centre) / axis.octaves)
    const group = selection()
    plot.text(freq(group.low) + ' – ' + freq(group.high))
    points(m).forEach((p, i) => {
      const { width, stem, dot } = stems[i]
      const y = 82 - Math.sqrt(Math.abs(p.level) / 100) * 72
      const centre = x(p.hz)
      const l = x(p.hz - p.width / 2)
      const r = x(p.hz + p.width / 2)
      width(p.width ? 'M' + l + ' 82V' + y + 'H' + r + 'V82Z' : '')
      stem('M' + centre + ' 82V' + y)
      dot(centre / 360, y / 100)
      dot.element.classList.toggle('negative', p.level < 0)
      for (const item of [width, stem, dot])
        item.element.classList.toggle('chosen', selected(m).includes(i))
    })
  })
  return drag(
    plot,
    'Balance contacts',
    () => ({ base: selection() }),
    (q, held) => {
      const offset = travel(q, held)
      if (!offset) return
      const hz = held.base.hz * 2 ** (offset.dx * axis.octaves)
      const { level } = contact.move(held.base, 'place', 0, offset.dy / 0.72)
      editor.session.reshape(m, (drawing) => shape(drawing, held.base, { hz, level }))
    }
  )
}

export function groupFields(m, selection, { take, pitched, preview }) {
  function control(key, name, spec) {
    return drawingNumber(
      m,
      { ...spec, name },
      () => selection()[key],
      (drawing, value, base) => shape(drawing, base, { [key]: value }),
      selection
    )
  }
  function field(key, label, name, spec) {
    return row('pair', span('pair-name', label), gap(), control(key, name, spec))
  }
  const surface = raking(m)
  const group = selected(m).length > 1
  const start = surface
    ? field('place', 'Place', 'First ridge', place)
    : field('at', 'Start', 'First start', at)
  const peak = field('level', group ? 'Peak' : 'Gain', 'Peak gain', {
    ...level,
    min: 0
  })
  const spacing =
    group &&
    (surface
      ? field('spread', 'Span', 'Distance between outer ridges', { ...place, min: 0, max: 99 })
      : take
        ? field('spread', 'Span', 'Time between first and last hit', at)
        : field('span', 'Span', 'Selection length', duration))
  if (take) {
    const above = pitched()
      ? noteKeys(
          group ? 'Lowest' : 'Pitch',
          control('low', 'Contact pitch', noteField(hz)),
          preview
        )
      : [recording(take), div('contact-fields', pair(take, 'seek', 'Seek'), pair(take, 'size'))]
    return [...above, div(group ? 'contact-fields hits' : 'contact-fields', start, spacing, peak)]
  }
  return [
    bands(m, selection),
    div('contact-fields', field('hz', 'Centre', 'Pitch centre', hz), peak),
    div(
      'contact-fields',
      start,
      spacing,
      field('rise', 'Rise', 'Longest rise', rise),
      field('decay', 'Tail', 'Longest tail', decay)
    )
  ]
}
