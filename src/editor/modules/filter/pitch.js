import { short, span } from '../../fabric/elements.js'
import { freq, ms } from '../../fabric/parameter.js'
import { symbol } from '../../fabric/symbols.js'
import { notes } from '../../model/notes.js'
import { param, part } from '../../workspace/context.js'
import { intervalAction } from '../intervals.js'

// the return can ring below the cutoff. keep the note and the tuning
// action together, even when the response graph changes its selection.
export function pitchLabel(plot) {
  const mark = plot.trace('ring-pitch')
  const tail = span('')
  const note = span('')
  let target
  const tune = short(
    'Tune ring to key',
    [note, symbol('down')],
    () => {
      if (target) intervalAction(param(target, 'key'))?.action(tune)
    },
    'ring-key'
  )
  tune.setAttribute('aria-haspopup', 'dialog')
  tune.addEventListener('pointerdown', (e) => e.stopPropagation())
  plot.append(span('legend', tune, tail))

  function text(label, next) {
    if (label.textContent !== next) label.textContent = next
  }

  return (axis, tuning, m, before = '', after = '') => {
    const ring = tuning?.ring
    const visible = ring >= axis.min && ring <= axis.max
    mark(visible ? 'M' + (360 * axis.fraction(ring)).toFixed(2) + ' 0V100' : '')
    const name = ring ? 'Ring ' + notes.format(ring) : ''
    target = ring && part(m.id) ? m : null
    tune.toggleAttribute('hidden', !target)
    text(note, name)
    const pitch = tuning ? freq(tuning.cutoff) : ''
    const duration = tuning?.decay ? ' · ' + ms(tuning.decay) : ''
    const prefix = (target ? '' : name) + (ring ? ' · ' : '')
    text(tail, prefix + before + pitch + duration + after)
  }
}
