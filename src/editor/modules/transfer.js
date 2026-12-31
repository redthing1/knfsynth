import { plotPoint } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'

function excursion(g) {
  const band = g.trace('shade')
  const heard = g.trace('played')
  let left, right
  function show(range, span) {
    const x = (value) => clamp(0.5 + (0.5 * value) / span)
    const a = range ? x(range.low) : 0
    const b = range ? x(range.high) : 0
    if (left === a && right === b) return
    left = a
    right = b
    band(a < b ? 'M' + a * 360 + ' 0H' + b * 360 + 'V100H' + a * 360 + 'Z' : '')
    heard.element.style.clipPath = 'inset(0 ' + (100 - b * 100) + '% 0 ' + a * 100 + '%)'
  }
  show(null, 1)
  return { heard, show }
}

function curve(samples, scale) {
  let path = ''
  for (let i = 0; i < samples.length; ++i)
    path += plotPoint(i / (samples.length - 1), 0.5 - scale * samples[i])
  return path
}

export function transferCurve(g, reference = 'compared-response') {
  const dry = g.trace('gate-line')
  const ghost = g.trace(reference)
  const line = g.trace()
  const played = excursion(g)

  function draw(span, shape, preview) {
    // keep unity still while the knees move.
    let limit = Math.max(1, span)
    for (const value of shape) limit = Math.max(limit, Math.abs(value))
    if (preview) for (const value of preview) limit = Math.max(limit, Math.abs(value))
    const scale = 0.45 / limit
    dry('M0 ' + (50 + 100 * scale * span) + 'L360 ' + (50 - 100 * scale * span))
    const path = curve(shape, scale)
    line(path)
    played.heard(path)
    ghost(preview ? curve(preview, scale) : '')
  }

  return { draw, show: played.show }
}
