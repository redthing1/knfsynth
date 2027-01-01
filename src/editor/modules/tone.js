import { math } from '../../host/wasm/module.js'
import { plotAxis } from '../fabric/adjustment.js'
import { param, val } from '../workspace/context.js'
import { read } from '../workspace/readout.js'
import { waveHeight } from './source_trace.js'

// Look only where the triangle bends. A pulse edge, a lower wave or a
// second voice can be louder, or hide the bend entirely.
export function bends(samples, span, scale, tone) {
  if (tone.shape < 0.85 || tone.shape > 1.55) return []
  const period = span / tone.subTurns
  const shoulder = Math.max(2, Math.round(period * 0.05))
  const phase = math.triangleBend(tone.shape, tone.skew) - tone.phase / 100
  const points = []
  for (let turn = 0; turn < tone.subTurns; turn++) {
    const centre = Math.round((turn + (phase - Math.floor(phase))) * period)
    // The band-limited peak can sit a few samples off the ideal corner.
    for (let i = Math.max(1, centre - 3); i <= Math.min(span - 1, centre + 3); i++) {
      const peak = samples[i]
      if (peak < samples[i - 1] || peak <= samples[i + 1]) continue
      if (Math.abs(samples[i - 1] - samples[i + 1]) > 0.17) continue
      const left = samples[Math.max(0, i - shoulder)]
      const right = samples[Math.min(samples.length - 1, i + shoulder)]
      if (peak - Math.max(left, right) < 0.055) continue
      points.push({ x: i / span, y: waveHeight(samples, i, scale) })
      break
    }
  }
  return points
}

export function toneGesture(m, plot, scope) {
  const grips = []
  let points = []
  const warp = param(m, 'skew')

  plot.bends = (positions) => {
    if (points === positions) return
    points = positions
    points.forEach(({ x, y }, i) => {
      grips[i] ??= plot.handle('Warp', 'node bend-point')
      grips[i](x, y)
    })
    for (let i = points.length; i < grips.length; i++) grips[i].element.hidden = true
  }

  function hit({ x, y, w, h }, radius = 11) {
    return (
      !scope.editing() && points.some((p) => Math.hypot((p.x - x) * w, (p.y - y) * h) <= radius)
    )
  }

  function at(x, y) {
    const { left, top, width: w, height: h } = plot.getBoundingClientRect()
    return hit({ x: (x - left) / w, y: (y - top) / h, w, h })
  }

  function indicate(grip) {
    if (plot.hasAttribute('data-bend') === grip) return
    plot.toggleAttribute('data-bend', grip)
    plot.nextElementSibling.querySelector('.axis-y').textContent = grip ? 'Warp ↔' : 'Warp ↕'
  }
  const axes = plot.fieldAt
  plot.fieldAt = (point) => (at(point.x, point.y) ? warp : axes(point))
  plot.addEventListener('pointermove', (e) => {
    if (e.buttons || e.pointerType === 'touch') return
    indicate(at(e.clientX, e.clientY))
  })
  plot.addEventListener('pointerleave', () => indicate(false))
  plot.addEventListener('lostpointercapture', () => indicate(false))

  return (p) => {
    const grip = hit(p, p.ev.pointerType === 'touch' ? 19 : 11)
    indicate(grip)
    if (!grip) return
    const wave = val(m, 'shape')
    const travel = math.triangleBend(wave, 100) - math.triangleBend(wave, 0)
    const across = plotAxis(warp, p.w, (p.w * travel) / val(m, 'subTurns'))
    return (q) => {
      across(q.dx, q.travel('x').fine)
      read('Warp', warp.format())
    }
  }
}

// A knob, a caption and the plot all have the same before/after reference.
export function bindTone(card, plot) {
  const axes = [
    ['shape', '.axis-x', 'data-wave'],
    ['skew', '.axis-y', 'data-warp']
  ]
  const caption = plot.nextElementSibling
  const fields = axes.map(([key, selector, flag]) => {
    const axis = caption.querySelector(selector)
    const dial = card.querySelector('[data-control$=".' + key + '"]')
    return { axis, dial, flag }
  })
  function bind(control) {
    control.addEventListener('pointerdown', (e) => {
      if (
        e.button !== 0 ||
        !control.hasPointerCapture(e.pointerId) ||
        plot.classList.contains('source-spectrum')
      )
        return
      plot.startLine = plot.querySelector('.main-line').getAttribute('d')
      const origin = fields.map(({ dial }) => dial.parameter.value)
      const mark = () =>
        fields.forEach(({ dial, flag }, i) => {
          plot.toggleAttribute(flag, dial.parameter.value !== origin[i])
        })

      control.addEventListener('pointermove', mark)
      control.addEventListener(
        'lostpointercapture',
        () => {
          control.removeEventListener('pointermove', mark)
          delete plot.startLine
          for (const { flag } of fields) plot.removeAttribute(flag)
          plot.reactive()
        },
        { once: true }
      )
    })
  }
  bind(plot)
  for (const { dial, axis } of fields) {
    bind(dial)
    bind(axis)
  }
}
