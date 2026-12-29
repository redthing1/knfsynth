import { freq } from '../../fabric/parameter.js'
import { span } from '../../fabric/elements.js'
import { notes } from '../../model/notes.js'
import { editor } from '../../workspace/context.js'
import { math } from '../../../host/wasm/module.js'
import { clamp } from '../../model/patch.js'

// use the same log scale for a single filter and for the result of a chain.
// always sample every tuned cutoff, even if a narrow notch falls between pixels.
export function frequencyGrid(cut, tunings, rate, count) {
  const limit = cut.fraction(rate * 0.49999)
  const x = Array.from({ length: count + 1 }, (_, i) => (limit * i) / count)
  for (const { cutoff, lower } of tunings) {
    x.push(cut.fraction(cutoff))
    if (lower >= cut.min) x.push(cut.fraction(lower))
  }
  x.sort((a, b) => a - b)
  const hz = x.map((t) => cut.min * (cut.max / cut.min) ** t)
  return { x, hz }
}

export function responseHeight(level) {
  return clamp(0.4 - 0.31 * Math.log10(Math.max(0.001, level)), 0.06, 0.94)
}

export function responseLine(grid, values) {
  let path = ''
  for (const [i, x] of grid.x.entries()) {
    const level = Math.hypot(values[2 * i], values[2 * i + 1])
    const y = responseHeight(level)
    path += (i ? 'L' : 'M') + (360 * x).toFixed(2) + ' ' + (100 * y).toFixed(2)
  }
  return grid.x.at(-1) < 1 ? path + 'V102' : path
}

export function response(model, key, rate, cut, inspect, played) {
  const tuning = math.filterPitches(model, key, rate)
  const peak = played?.damping ? { cutoff: played.high * rate } : tuning
  const grid = frequencyGrid(cut, [peak], rate, 148)
  const levels = math.filterCurve(model, grid.hz, key, rate, played)
  inspect?.(grid, levels)
  return { path: responseLine(grid, levels), tuning }
}

export function ringing(plot) {
  const mark = plot.trace('ring-pitch')
  return (cut, { cutoff, ring }) => {
    const x = (360 * cut.fraction(ring)).toFixed(2)
    mark(ring >= cut.min && ring <= cut.max ? 'M' + x + ' 0V100' : '')
    return freq(cutoff) + (ring ? ' · Ring ' + notes.format(ring) : '')
  }
}

export function filterDrag({ m, cut, q }, start) {
  let x = cut.fraction(),
    y = q.fraction()
  let prevX = 0,
    prevY = 0
  // clicking away from a single handle places it immediately. on a
  // combined plot the closest handle always moves relative to its start.
  if (start && !start.ev.shiftKey) {
    const dx = (start.x - x) * start.w
    const dy = (start.y - 0.91 + 0.82 * y) * start.h
    if (Math.hypot(dx, dy) > 9) {
      prevX = x - start.x
      prevY = 0.91 - 0.82 * y - start.y
    }
  }
  return ({ dx, dy, ev }) => {
    const speed = ev.shiftKey ? 0.1 : 1
    if (dx !== prevX) {
      x += (dx - prevX) * speed
      editor.session.update(m, 'cut', cut.at(x))
      prevX = dx
    }
    if (dy !== prevY) {
      y -= ((dy - prevY) * speed) / 0.82
      editor.session.update(m, 'q', q.at(y))
      prevY = dy
    }
  }
}

export function probe(plot, handle) {
  const mark = plot.trace('reading')
  const value = span('probe-gain')
  plot.append(value)
  let grid, levels, x, over
  function paint() {
    if (over) {
      value.hidden = false
      value.classList.toggle('left', x > 0.6)
      value.textContent = handle.text()
      return mark('')
    }
    const hidden = x == null || !grid || x > grid.x.at(-1)
    value.hidden = hidden
    if (hidden) return mark('')
    let i = 0
    while (i + 1 < grid.x.length && Math.abs(grid.x[i + 1] - x) <= Math.abs(grid.x[i] - x)) i++
    const gain = Math.hypot(levels[2 * i], levels[2 * i + 1])
    const u = (360 * grid.x[i]).toFixed(2),
      v = (100 * responseHeight(gain)).toFixed(2)
    mark('M' + u + ' 0V100M' + (+u - 3) + ' ' + v + 'h6')
    value.textContent =
      freq(grid.hz[i]) + ' · ' + (gain ? (20 * Math.log10(gain)).toFixed(1) : '−∞') + ' dB'
    value.classList.toggle('left', x > 0.6)
  }
  plot.addEventListener('pointermove', (e) => {
    const rect = plot.getBoundingClientRect()
    x = e.buttons ? null : (e.clientX - rect.left) / rect.width
    over =
      x !== null &&
      handle &&
      handle.hit({ x, y: (e.clientY - rect.top) / rect.height, w: rect.width, h: rect.height })
    paint()
  })
  const hide = () => {
    x = null
    over = false
    paint()
  }
  plot.addEventListener('pointerleave', hide)
  plot.addEventListener('pointerdown', hide)
  return (points, data) => {
    grid = points
    levels = data
    paint()
  }
}
