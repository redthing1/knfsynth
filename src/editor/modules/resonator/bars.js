import { limits } from '../../../knf/patch/catalog.js'
import { div, span } from '../../fabric/elements.js'
import { barName } from '../../model/bar_position.js'
import { notes } from '../../model/notes.js'
import { freq } from '../../fabric/parameter.js'
import { svg } from '../../fabric/plot.js'
import { clamp } from '../../model/patch.js'
import { drag } from '../../workspace/controls.js'
import { read } from '../../workspace/readout.js'

export function barNames(plot) {
  const keys = Array.from({ length: limits.modes }, () => span(''))
  plot.prepend(div('strike-notes', keys))
  return (rings, index) => {
    rings.forEach((ring, i) => {
      const note = barName(notes.pitch(ring.frequency))
      if (keys[i].textContent !== note) keys[i].textContent = note
      keys[i].classList.toggle('current', i === index)
    })
  }
}

export function ringBars(plot, picker) {
  const width = 360 / limits.modes
  const bars = Array.from({ length: limits.modes }, (_, i) => {
    const left = (i + 0.1) * width
    const bar = svg('rect', { x: left, width: width * 0.8, class: 'column' })
    plot.svg.append(bar)
    return bar
  })
  const focus = svg('rect', { class: 'mode-focus', width, height: 100 })
  plot.svg.prepend(focus)
  const rest = plot.trace('bar-end')
  const liveLevel = plot.trace('touch-energy')
  function paint(rows, power, height, reference, group) {
    const x = String(width * picker.view.i)
    if (focus.getAttribute('x') !== x) focus.setAttribute('x', x)
    const tick = (i, level) =>
      'M' + (i + 0.1) * width + ' ' + (95 - 90 * level).toFixed(2) + 'h' + width * 0.8
    let outline = '',
      active = ''
    for (const [i, b] of bars.entries()) {
      const r = rows[i]
      const h = (90 * height(r, i)).toFixed(2)
      if (b.getAttribute('height') !== h) {
        b.setAttribute('y', 95 - Number(h))
        b.setAttribute('height', h)
      }
      b.classList.toggle('silenced', !r.level)
      b.classList.toggle('upper', group ? !!group[i] : i === picker.view.i)
      if (reference) outline += tick(i, reference(r, i))
      const energy = power?.[i]
      if (energy > 1e-8) active += tick(i, clamp(1 + Math.log10(energy) / 8))
    }
    rest(outline)
    liveLevel(active)
  }
  return paint
}

export function modeBars(plot, picker, describe) {
  drag(
    plot,
    null,
    () => true,
    (q) => picker.choose(picker.at(q.x))
  )
  let heard
  plot.addEventListener('pointermove', (e) => {
    if (!heard || e.buttons) return
    const i = picker.at(e.offsetX / plot.clientWidth)
    const mode = heard[i]
    read('#' + (i + 1) + ' · ' + freq(mode.frequency), describe(mode))
  })
  const paint = ringBars(plot, picker)
  return (rows, power, height, reference) => {
    heard = rows
    paint(rows, power, height, reference)
  }
}
