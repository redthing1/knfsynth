import { math } from '../../../host/wasm/module.js'
import { el } from '../../fabric/elements.js'
import { limits } from '../../../knf/patch/catalog.js'
import { curve } from '../../fabric/plot.js'
import { cycleScale } from '../../model/wavetable.js'
import { clamp } from '../../model/patch.js'

// show the first eight harmonics separately. further up, a third octave
// per line leaves a readable trace even in a short strip.
const edges = [1]
while (edges.at(-1) < limits.tableSamples / 2) {
  const n = edges.at(-1)
  edges.push(n < 8 ? n + 1 : Math.round(n * 2 ** (1 / 3)))
}

function levels(samples) {
  const bins = math.cycleSpectrum(samples)
  const result = []
  for (let i = 1; i < edges.length && edges[i - 1] < bins.length / 2; i++) {
    let power = 0
    for (let k = 2 * edges[i - 1]; k < Math.min(bins.length, 2 * edges[i]); k++) {
      power += bins[k] * bins[k]
    }
    result.push(clamp(1 + Math.log10(4 * power) / 6))
  }
  return result
}

export function spectrum() {
  const strip = el('canvas', 'wave-bands')
  strip.width = 1024
  strip.setAttribute('aria-hidden', 'true')
  const painter = strip.getContext('2d')
  const previous = []
  let ink
  // references change only on a new pencil stroke. cursor and modulation
  // moves change no pixels in the spectrum, so just move the markers.
  const paint = (frames) => {
    if (!strip.isConnected) return
    const color = getComputedStyle(strip).color
    if (
      ink !== color ||
      previous.length !== frames.length ||
      previous[0]?.samples.length !== frames[0].samples.length
    ) {
      ink = color
      previous.length = 0
      strip.height = edges.filter((n) => n < frames[0].samples.length / 2).length
      painter.clearRect(0, 0, strip.width, strip.height)
      painter.fillStyle = ink
    }
    let start = 0
    for (const [i, { at, samples }] of frames.entries()) {
      const next = frames[i + 1]
      const end = next ? Math.round((at + next.at) * 0.5 * strip.width) : strip.width
      const old = previous[i]
      if (old?.samples !== samples || old.start !== start || old.end !== end) {
        const energy = old?.samples === samples ? old.energy : levels(samples)
        previous[i] = { samples, energy, start, end }
        painter.clearRect(start, 0, end - start, strip.height)
        for (const [j, level] of energy.entries()) {
          if (!level) continue
          painter.globalAlpha = level
          painter.fillRect(start, strip.height - 1 - j, end - start, 1)
        }
      }
      start = end
    }
  }
  return { strip, paint }
}

// samples change by replacement. a position or tuning edit should leave
// the pencil and its neighbours alone.
export function cycleTrace(plot, style) {
  const trace = plot.trace(style)
  let prior, level
  return (samples, scale) => {
    if (samples === prior && level === scale) return
    prior = samples
    level = scale
    if (!samples) return trace('')
    const amplitude = scale ?? cycleScale(samples)
    const n = samples.length
    trace(curve(n, (x) => 0.5 - (0.46 * samples[Math.round(n * x) % n]) / amplitude))
  }
}

// a dark cell is close to a sine. scale by the wave itself so two
// versions of the same sound at different levels have the same shade.
function brightness(samples) {
  const bins = math.cycleSpectrum(samples)
  let total = 0,
    upper = 0
  for (let i = 2; i < bins.length; i += 2) {
    const energy = bins[i] ** 2 + bins[i + 1] ** 2
    upper += energy * (1 - 2 / i)
    total += energy
  }
  return total ? Math.sqrt(upper / total) : 0
}

function regions(points, paint) {
  let start = 0
  for (const [i, p] of points.entries()) {
    const end = i + 1 < points.length ? (p.at + points[i + 1].at) * 0.5 : 1
    paint(p, start, end)
    start = end
  }
}

export function travelField(plot, multi) {
  if (!multi) {
    const map = spectrum()
    plot.prepend(map.strip)
    return (rows) => map.paint(rows[0].frames)
  }

  const tones = new WeakMap()
  const shades = Array.from({ length: 16 }, (_, i) => {
    const path = plot.trace('travel-cell')
    path.element.style.fillOpacity = (i / 32).toString()
    return path
  })
  let last
  return (rows) => {
    if (rows === last) return
    last = rows
    const paths = shades.map(() => '')
    regions(rows, (row, bottom, top) => {
      regions(row.frames, ({ samples }, left, right) => {
        if (!tones.has(samples)) tones.set(samples, brightness(samples))
        const shade = Math.round((shades.length - 1) * tones.get(samples))
        paths[shade] +=
          'M' +
          360 * left +
          ' ' +
          (1 - top) * 100 +
          'H' +
          360 * right +
          'V' +
          (1 - bottom) * 100 +
          'H' +
          360 * left +
          'Z'
      })
    })
    shades.forEach((draw, i) => draw(paths[i]))
  }
}
