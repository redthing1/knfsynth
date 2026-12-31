import { math } from '../../../host/wasm/module.js'
import { limits, strikeMaps } from '../../../knf/patch/catalog.js'
import { cmd, div, span } from '../../fabric/elements.js'
import { midi } from '../../fabric/parameter.js'
import { plotPoint } from '../../fabric/plot.js'
import { notes } from '../../model/notes.js'
import { clamp } from '../../model/patch.js'
import { across, along, contactNodes, snapPosition, surfaceWidth } from '../../model/resonator.js'
import { param } from '../../workspace/context.js'
import { drag, plotField } from '../../workspace/controls.js'
import { read } from '../../workspace/readout.js'

const rail = 0.09
const x = (position) => (360 * across(position)).toFixed(2)
const height = (signed, level) => (signed ? 0.56 - 0.36 * level : 0.92 - 0.72 * level)

function curve(profile, signed) {
  let d = ''
  for (const [i, v] of profile.entries()) {
    d += plotPoint(across(i / (profile.length - 1)), height(signed, v), i === 0)
  }
  return d
}

function surface(plot) {
  const zero = plot.trace('strike-zero')
  const nodes = plot.trace('touch-nodes')
  const dry = plot.trace('base-line')
  const trace = plot.trace()
  let last
  return (model, i, partner, geometry, signed) => {
    if (!last || i !== last.i || geometry !== last.geometry || signed !== last.signed) {
      const axis = 100 * height(signed, 0)
      zero('M9 ' + axis + 'H351')
      // broad tips can make a whole mode nearly quiet. find exact nodes on the bare surface.
      const stops = signed ? contactNodes(math.touchProfile(geometry, i)) : []
      nodes(stops.map((at) => 'M' + x(at) + ' ' + (axis - 4) + 'v8').join(''))
      last = {
        stops,
        i,
        geometry,
        signed,
        bare: curve(math.strikeProfile({ ...model, mallet: 0 }, i, 241, partner), signed)
      }
    }
    if (model.mallet !== last.width) {
      last.width = model.mallet
      dry(last.width ? last.bare : '')
      trace(last.width ? curve(math.strikeProfile(model, i, 241, partner), signed) : last.bare)
    }
    return last.stops
  }
}

function barNames(plot) {
  const keys = Array.from({ length: limits.modes }, () => span(''))
  plot.prepend(div('strike-notes', keys))
  return (rings, index) => {
    rings.forEach((ring, i) => {
      const note = midi(Math.round(notes.pitch(ring.frequency)))
      if (keys[i].textContent !== note) keys[i].textContent = note
      keys[i].classList.toggle('current', i === index)
    })
  }
}

export function strikePosition(m, plot, picker) {
  const point = param(m, 'position')
  const width = param(m, 'mallet')
  const footprint = plot.trace('touch-area')
  const profile = surface(plot)
  const names = barNames(plot)
  const stem = plot.trace('touch-line')
  const played = plot.trace('touch-played')
  const dot = plot.handle('Strike')
  const left = plot.handle('Mallet', 'node strike-edge')
  const right = plot.handle('Mallet', 'node strike-edge')
  let stops, bank

  function paint(model, rings, partner, geometry, map) {
    bank = map === strikeMaps.bars && rings
    const signed = map === strikeMaps.surface
    const i = picker.view.i
    if (bank) names(rings, i)
    else stops = profile(model, i, partner, geometry, signed)

    const base = point.fraction()
    const half = width.fraction() / 2
    const start = base - half,
      end = base + half
    left(across(start), rail)
    right(across(end), rail)
    left.element.hidden = start < 0
    right.element.hidden = !half || end > 1
    const a = x(clamp(start)),
      b = x(clamp(end))
    const bottom = bank ? 53 : 95
    footprint(half ? 'M' + a + ' 9H' + b + 'V' + bottom + 'H' + a + 'Z' : '')
    stem('M' + a + ' 9H' + b + 'M' + x(base) + ' 9V' + bottom)

    const at = model.position / 100
    const y = bank ? 0.34 : height(signed, rings[i].strike)
    dot(across(at), y)
    const active = model.position !== point.value || model.mallet !== width.value
    const spread = model.mallet / 200
    played(
      active
        ? 'M' + x(clamp(at - spread)) + ' 9H' + x(clamp(at + spread)) + 'M' + x(at) + ' 9V' + bottom
        : ''
    )
  }

  function grip({ x, y, w, h }) {
    if (Math.abs(y - rail) * h > 9) return false
    const distance = Math.abs(along(x) - point.fraction())
    return Math.abs(distance - width.fraction() / 2) * surfaceWidth * w < 11
  }

  function describe(i) {
    read('Bar ' + (i + 1), notes.format(bank[i].frequency), 'Mallet ' + width.format())
  }

  plot.addEventListener('pointermove', (event) => {
    if (event.buttons) return
    const { left, top, width: w, height: h } = plot.getBoundingClientRect()
    const size = grip({ x: (event.clientX - left) / w, y: (event.clientY - top) / h, w, h })
    plot.classList.toggle('sizing', size)
    if (bank && !size) describe(picker.at(clamp(along((event.clientX - left) / w))))
    else read(size ? 'Mallet' : 'Strike', size ? width.format() : point.format())
  })
  plotField(plot, m, (q) => (grip(q) ? 'mallet' : 'position'))
  plot.plotActions = (_, point) => {
    if (!bank) return []
    const { left, width } = plot.getBoundingClientRect()
    const i = picker.at(clamp(along((point.x - left) / width)))
    return [cmd('Tune bar ' + (i + 1), () => picker.edit(i, 'Tune'))]
  }
  drag(
    plot,
    'Strike ' + m.name,
    (q) => {
      const at = point.fraction()
      if (grip(q)) {
        const initial = width.fraction()
        const side = along(q.x) < at ? -1 : 1
        return { size: true, initial, side }
      }
      const near = Math.abs(across(at) - q.x) * q.w < 7
      const relative = near || q.ev.shiftKey
      return { relative, at: relative ? at : along(q.x) }
    },
    (q, start) => {
      const { dx, fine } = q.travel('x')
      const step = dx / surfaceWidth
      if (start.size) {
        const travel = start.initial ? start.side * step : Math.abs(step)
        width.set(100 * clamp(start.initial + 2 * travel))
      } else {
        const position = clamp(start.at + step)
        const snap = !fine && (!start.relative || dx)
        if (bank) {
          const i = picker.at(position)
          picker.choose(i)
          point.set(100 * (fine ? position : (i + 0.5) / limits.modes))
          if (!fine) return describe(i)
        } else point.set(100 * (snap ? snapPosition(position, stops, q.w) : position))
      }
      read('Strike ' + point.format(), 'Mallet ' + width.format())
    }
  )
  return paint
}
