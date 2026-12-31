import { freq, ms } from '../../fabric/parameter.js'
import { span } from '../../fabric/elements.js'
import { fill } from '../../fabric/plot.js'
import { notes } from '../../model/notes.js'
import { editor } from '../../workspace/context.js'
import { live } from '../../workspace/live.js'
import { spectrumOverlay } from './spectrum.js'
import { math } from '../../../host/wasm/module.js'

// use the same log scale for a single filter and for the result of a chain.
// always sample every tuned cutoff, even if a narrow notch falls between pixels.
export function frequencyGrid(cut, tunings, rate, count) {
  const limit = cut.fraction(rate * 0.49999)
  const x = Array.from({ length: count + 1 }, (_, i) => (limit * i) / count)
  let interval = Infinity
  for (const { cutoff, second, dip, step } of tunings) {
    if (step) interval = Math.min(interval, step)
    x.push(cut.fraction(cutoff))
    if (second >= cut.min && second <= cut.max) x.push(cut.fraction(second))
    if (dip && dip < rate / 2 && dip <= cut.max) {
      const centre = cut.fraction(dip)
      x.push(centre)
      // a deep null can move several pixels between otherwise similar curves.
      for (const d of [0.001, 0.003]) {
        if (centre > d) x.push(centre - d)
        if (centre + d < limit) x.push(centre + d)
      }
    }
  }
  x.sort((a, b) => a - b)
  const hz = x.map((t) => cut.min * (cut.max / cut.min) ** t)
  return { x, hz, interval }
}

export function responseHeight(level) {
  const y = 0.4 - 0.31 * Math.log10(Math.max(0.001, level))
  // keep the scale fixed as peaks cross. only the top division tapers,
  // leaving room for high resonances without clipping a flat summit.
  return y < 0.2 ? 0.04 + 0.16 / (1 + (0.2 - y) / 0.16) : Math.min(0.94, y)
}

const gainAt = (values, i) => Math.hypot(values[2 * i], values[2 * i + 1])

// keep the edited value still. mark the sounding corner on the curve itself.
export function playedCorner(grid, values, axis, field, tuning) {
  if (!tuning) return
  const x = axis.fraction(tuning.cutoff)
  if (Math.abs(x - axis.fraction(field.value)) < 0.035) return
  const i = grid.x.indexOf(x)
  if (i < 0) return
  const y = responseHeight(gainAt(values, i))
  const path = 'M' + (360 * x).toFixed(2) + ' ' + (100 * y - 3).toFixed(2) + 'v6'
  return { x, y, path }
}

export function responseLine(grid, values, height = responseHeight, open = false) {
  let path = ''
  for (const [i, x] of grid.x.entries()) {
    const y = height(gainAt(values, i))
    path += (i ? 'L' : 'M') + (360 * x).toFixed(2) + ' ' + (100 * y).toFixed(2)
  }
  return !open && grid.x.at(-1) < 1 ? path + 'V102' : path
}

// once a tooth is narrower than a few pixels, draw its measured range.
// a sampled zigzag there would move in the opposite direction on a sweep.
function denseRange(grid, values, start, span) {
  const upper = [],
    lower = []
  let i = start
  while (i < grid.hz.length) {
    const hz = grid.hz[i]
    const stop = hz + Math.max(1.25 * grid.interval, hz * span)
    let low = Infinity,
      high = 0
    const first = i
    do {
      const value = gainAt(values, i++)
      low = Math.min(low, value)
      high = Math.max(high, value)
    } while (i < grid.hz.length && grid.hz[i] < stop)
    const x = (180 * (grid.x[first] + grid.x[i - 1])).toFixed(2) + ' '
    upper.push(x + (100 * responseHeight(high)).toFixed(2))
    lower.push(x + (100 * responseHeight(low)).toFixed(2))
  }
  return { upper, lower }
}

// the selected filter and the finished path share a pixel limit.
export function responseShape(plot, grid, values) {
  if (Number.isFinite(grid.interval)) {
    const width = Math.max(180, plot.clientWidth)
    const span = (3 * Math.log(grid.hz.at(-1) / grid.hz[0])) / width
    const start = grid.hz.findIndex((hz) => hz * span > grid.interval)
    if (start > 0) {
      const { upper, lower } = denseRange(grid, values, start, span)
      const path = responseLine({ x: grid.x.slice(0, start) }, values, responseHeight, true)
      return {
        line: path + 'L' + upper.join('L'),
        floor: path + 'L' + lower.join('L'),
        range: 'M' + upper.join('L') + 'L' + lower.reverse().join('L') + 'Z'
      }
    }
  }
  const path = responseLine(grid, values)
  return { line: path, floor: path, range: '' }
}

export function responsePlot(plot) {
  const shade = plot.trace('shade')
  const range = plot.trace('response-range')
  const line = plot.trace()
  return (grid, values) => {
    const shape = responseShape(plot, grid, values)
    line(shape.line)
    shade(fill(shape.floor))
    range(shape.range)
  }
}

export function response(model, key, rate, cut, inspect, played) {
  const tuning = math.filterPitches(model, key, rate)
  const peak = played?.damping ? { cutoff: played.high * rate } : tuning
  const grid = frequencyGrid(cut, [peak], rate, 148)
  const levels = math.filterCurve(model, grid.hz, key, rate, played)
  inspect?.(grid, levels)
  const corner = playedCorner(grid, levels, cut, cut, tuning)
  return { path: responseLine(grid, levels), tuning, corner }
}

export function ringing(plot) {
  const mark = plot.trace('ring-pitch')
  return (cut, tuning) => {
    if (!tuning) return mark('')
    const { cutoff, ring } = tuning
    const x = (360 * cut.fraction(ring)).toFixed(2)
    mark(ring >= cut.min && ring <= cut.max ? 'M' + x + ' 0V100' : '')
    const duration = tuning.decay ? ' · ' + ms(tuning.decay) : ''
    return freq(cutoff) + (ring ? ' · Ring ' + notes.format(ring) + duration : '')
  }
}

export function filterDrag({ m, cut, q, axis = cut, corner, scale = 1 }, start) {
  let x = axis.fraction(cut.value),
    y = q.fraction()
  let place = false
  // clicking away from a single handle places it immediately. on a
  // combined plot the closest handle always moves relative to its start.
  if (start && !start.ev.shiftKey) {
    const dx = (start.x - x) * start.w
    const dy = (start.y - 0.91 + 0.82 * y) * start.h
    const atCorner =
      corner && Math.hypot((start.x - corner.x) * start.w, (start.y - corner.y) * start.h) <= 11
    if (!atCorner && Math.hypot(dx, dy) > 9) {
      // place the corner we hear, keeping the pitch offset at pointer down.
      x = scale === 1 ? start.x : axis.fraction(axis.at(start.x) / scale)
      y = (0.91 - start.y) / 0.82
      place = true
    }
  }
  return (point) => {
    const { dx, dy, stepX, stepY } = point.travel()
    if (place || stepX) editor.session.update(m, cut.key, cut.clamp(axis.at(x + dx)))
    if (place || stepY) editor.session.update(m, q.key, q.at(y - dy / 0.82))
    place = false
  }
}

export function probe(plot, target, { handle, height = responseHeight, pitches } = {}) {
  const mark = plot.trace('reading')
  const value = span('plot-reading')
  plot.append(value)
  let grid, levels, delays, pointer, over, cursor
  const spectrum =
    target &&
    spectrumOverlay(plot, target, pitches, paint, (x) => {
      cursor = x
      paint()
    })
  if (target) live(value, paint)
  function paint() {
    const listening = plot.hasAttribute('data-heard') && plot.classList.contains('measuring')
    const x = listening ? cursor : pointer
    const hidden = x == null || !grid || x > grid.x.at(-1)
    const measuring = spectrum?.(value, hidden ? null : x)
    if (over && !listening) {
      value.hidden = false
      value.classList.toggle('left', x > 0.6)
      value.textContent = handle.text(over)
      return mark('')
    }
    value.hidden = hidden && !measuring
    value.classList.toggle('left', !hidden && x > 0.6)
    if (hidden) return mark('')
    if (measuring) return mark('M' + (360 * x).toFixed(2) + ' 0V100')
    let i = 0
    while (i + 1 < grid.x.length && Math.abs(grid.x[i + 1] - x) <= Math.abs(grid.x[i] - x)) i++
    const gain = gainAt(levels, i)
    const u = (360 * grid.x[i]).toFixed(2),
      v = (100 * height(gain)).toFixed(2)
    mark('M' + u + ' 0V100M' + (+u - 3) + ' ' + v + 'h6')
    const db = gain ? (20 * Math.log10(gain)).toFixed(1) : '−∞'
    value.textContent =
      freq(grid.hz[i]) + ' · ' + db + ' dB' + (delays ? ' · ' + ms(delays[i]) : '')
  }
  plot.addEventListener('pointermove', (e) => {
    const rect = plot.getBoundingClientRect()
    pointer = e.buttons ? null : (e.clientX - rect.left) / rect.width
    over =
      pointer !== null &&
      handle &&
      handle.hit({
        x: pointer,
        y: (e.clientY - rect.top) / rect.height,
        w: rect.width,
        h: rect.height
      })
    paint()
  })
  const hide = () => {
    pointer = null
    over = false
    paint()
  }
  plot.addEventListener('pointerleave', hide)
  plot.addEventListener('pointerdown', hide)
  return (points, data, delay) => {
    grid = points
    levels = data
    delays = delay
    paint()
  }
}
