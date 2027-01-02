import { math } from '../../../host/wasm/module.js'
import { plotAxis } from '../../fabric/adjustment.js'
import { freq } from '../../fabric/parameter.js'
import { plotPoint } from '../../fabric/plot.js'
import { notes } from '../../model/notes.js'
import { param } from '../../workspace/context.js'
import { showParam } from '../../workspace/readout.js'

// Transpose the sounding resonance, preserving the loop polarity and
// the interval between the played key and the reference pitch.
export function moveRing(pitch, ring, octaves, fine) {
  if (!octaves) return pitch
  const note = notes.pitch(ring) + 12 * octaves
  return fine ? pitch * 2 ** octaves : pitch * (math.hz(Math.round(note)) / ring)
}

export function loopTeeth(plot, m, axis, controls) {
  const tune = param(m, 'tune')
  const stretch = param(m, 'stretch')
  const damp = param(m, 'damp')
  const trails = plot.trace('comb-shift')
  const teeth = new Map()
  let placed = []

  function paint(points, ring) {
    const w = plot.clientWidth
    const h = plot.clientHeight
    let path = ''
    placed = []
    const positions = controls.map((control) => control.grip)
    function place(order, cutoff) {
      if (cutoff < axis.min || cutoff > axis.max || !w || !h) return
      const x = axis.fraction(cutoff)
      if (x * w < 8 || (1 - x) * w < 8) return
      // Keep the handles aligned with the resonances. Leave a gap where
      // a tap or a neighbouring tooth would take over the same gesture.
      const clear = (y) =>
        positions.every((p) => Math.abs(x - p.x) * w >= 18 || Math.abs(y - p.y) * h >= 18)
      let y = 1 - 10 / h
      while (y >= 0.45 && !clear(y)) y -= 19 / h
      if (y < 0.45) return

      let tooth = teeth.get(order)
      if (!tooth) {
        const pin = plot.handle('', 'node filter-point comb-tooth')
        pin.element.textContent = order
        tooth = { order, pin, across: order === 1 ? tune : stretch }
        teeth.set(order, tooth)
      }
      tooth.pin(x, y)
      Object.assign(tooth, { cutoff, x, y })
      positions.push(tooth)
      placed.push(tooth)
      const ideal = axis.fraction(order * ring)
      if ((x - ideal) * w > 8) path += plotPoint(ideal, y, true) + plotPoint(x, y, false)
    }
    if (ring) {
      place(1, ring)
      for (const { order, cutoff } of points) if (order) place(order, cutoff)
    }
    for (const tooth of teeth.values()) {
      if (!placed.includes(tooth)) tooth.pin.element.hidden = true
    }
    trails(path)
  }

  function hit(p) {
    let nearest,
      distance = p.ev?.pointerType === 'touch' ? 16 : 11
    for (const tooth of placed) {
      const d = Math.hypot((p.x - tooth.x) * p.w, (p.y - tooth.y) * p.h)
      if (d < distance) {
        distance = d
        nearest = tooth
      }
    }
    return nearest
  }

  function text({ order, cutoff }) {
    const pitch = notes.format(cutoff) + ' · ' + freq(cutoff)
    if (order === 1) return 'Ring ↔ · ' + pitch
    return pitch + ' · Stretch ↔ · Damp ↕'
  }

  function grab(tooth, p) {
    const { order, cutoff } = tooth
    if (order === 1) {
      const pitch = tune.value
      const octaves = Math.log2(axis.max / axis.min)
      return (point) => {
        const { dx, fine } = point.travel('x')
        tune.set(moveRing(pitch, cutoff, dx * octaves, fine))
        showParam(tune)
      }
    }
    const spread = plotAxis(stretch, p.w, Math.max(108, 0.38 * p.w))
    const fade = plotAxis(damp, p.h, Math.max(90, p.h))
    return ({ dx, dy, ev }) => {
      spread(dx, ev.shiftKey)
      fade(dy, ev.shiftKey)
      showParam(Math.abs(dx * p.w) > Math.abs(dy * p.h) ? stretch : damp)
    }
  }
  return { paint, hit, text, grab }
}
