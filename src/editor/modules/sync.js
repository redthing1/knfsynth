import { mark, row, span } from '../fabric/elements.js'
import { fmt } from '../fabric/parameter.js'
import { curve, plotPoint } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { dragAxis, number } from '../workspace/controls.js'
import { param } from '../workspace/context.js'
import { linkMode } from '../workspace/driver.js'

// the number field steps through intervals. a sweep should pass continuously
// between them without touching the clock or the strength of its reset.
function sweep(key, control, start, relative) {
  if (key !== 'ratio') return
  const scale = start.w / Math.max(240, start.w)
  // at soft sync's narrow lock, travel one harmonic to either side.
  if (relative > 0) {
    const step = (2 * scale * control.value) / relative
    return (point) => control.set(control.value + step * point.travel('x').stepX)
  }
  let at = control.fraction()
  return (point) => {
    at = clamp(at + point.travel('x').stepX * scale)
    control.set(control.at(at))
  }
}

function marks(crossings, span) {
  let path = ''
  for (let i = 0; i < crossings.length; ++i) {
    const edge = crossings[i]
    if (!edge) continue
    const x = (i + Math.abs(edge)) / span
    if (x >= 0.999) continue
    path += plotPoint(x, 0, true) + (edge < 0 ? 'V8' + plotPoint(x, 0.92, true) : '') + 'V100'
  }
  return path
}

function outline(window, span) {
  const n = Math.min(240, window.length - 1)
  const height = (x) => {
    const t = x * span
    const i = Math.min(window.length - 2, Math.floor(t))
    return 0.47 * (window[i] + (window[i + 1] - window[i]) * (t - i))
  }
  return curve(n, (x) => 0.5 - height(x)) + curve(n, (x) => 0.5 + height(x))
}

export function syncEditor(plot, wire, target) {
  const mode = linkMode(wire)
  const soft = mode.id === 'pull'
  const frequency = span('')
  const relative = span('sync-interval')
  const reading = span('sync-clock', frequency, relative)
  if (soft) reading.classList.add('pull')
  const controls = row(
    'sync-settings',
    row('sync-count', span('', span('sync-label', 'Clock '), '÷'), number(wire, 'every')),
    reading,
    row('sync-sweep', span('', 'Sweep ↔'), number(target, 'ratio')),
    row('sync-window', span('', 'Window ↕'), number(wire, 'window'))
  )
  const resets = plot.trace('sync-crossings')
  const edges = plot.trace('sync-edges')

  mark(plot, target.name + ' · Ratio ↔ · Window ↕ · Dashed without sync')
  let interval
  dragAxis(plot, wire, mode.name, [target, 'ratio'], 'window', (key, control, start) =>
    sweep(key, control, start, soft && interval)
  )
  plot.fieldAt = ({ y }) => {
    const box = plot.getBoundingClientRect()
    const height = (y - box.top) / box.height
    return height < 0.17 || height > 0.83 ? param(wire, 'window') : param(target, 'ratio')
  }
  function project(wave, link) {
    const enabled = link.on && link.depth
    return {
      reading: fmt(wave.clockHz) + ' Hz',
      ratio: wave.hz / wave.clockHz,
      reach: soft && enabled ? mode.range * link.depth * 0.01 : 0,
      resets: enabled ? marks(wave.crossings, wave.span) : '',
      edges: enabled && link.window ? outline(wave.window, wave.span) : ''
    }
  }
  function paint(state) {
    if (state.reading !== frequency.textContent) frequency.textContent = state.reading
    interval = state.ratio
    const text = fmt(interval, 3) + '×'
    if (text !== relative.textContent) relative.textContent = text
    if (soft) {
      const nearest = Math.round(interval)
      const offset = interval - nearest
      const reach = nearest ? state.reach : 0
      relative.style.setProperty('--reach', 100 * reach + '%')
      relative.style.setProperty('--position', 100 * (0.5 + offset) + '%')
      relative.classList.toggle('inside', !!reach && Math.abs(offset) <= reach)
      reading.title = nearest
        ? 'Pull towards ' + nearest + '× · ±' + fmt(reach, 3) + '×'
        : target.name + ' · Below half the clock rate'
    } else reading.title = target.name + ' · ' + text + ' the clock rate'
    resets(state.resets)
    edges(state.edges)
  }
  return { controls, project, paint }
}
