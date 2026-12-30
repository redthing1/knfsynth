import { mark, row, span } from '../fabric/elements.js'
import { fmt } from '../fabric/parameter.js'
import { curve, plotPoint } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { dragAxis, number } from '../workspace/controls.js'
import { param } from '../workspace/context.js'

// the number field steps through intervals. a sweep should pass continuously
// between them without touching the clock or the strength of its reset.
function sweep(key, control, start) {
  if (key !== 'ratio') return
  let at = control.fraction()
  const scale = start.w / Math.max(240, start.w)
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
  const frequency = span('')
  const relative = span('sync-interval')
  const reading = span('sync-clock', frequency, relative)
  const controls = row(
    'sync-settings',
    row('sync-count', span('', 'Clock ÷'), number(wire, 'every')),
    reading,
    row('sync-sweep', span('', 'Sweep ↔'), number(target, 'ratio')),
    row('sync-window', span('', 'Window ↕'), number(wire, 'window'))
  )
  const resets = plot.trace('sync-crossings')
  const edges = plot.trace('sync-edges')

  mark(plot, target.name + ' · Ratio ↔ · Window ↕ · Dashed without sync')
  dragAxis(plot, wire, 'Hard sync', [target, 'ratio'], 'window', sweep)
  plot.fieldAt = ({ y }) => {
    const box = plot.getBoundingClientRect()
    const height = (y - box.top) / box.height
    return height < 0.17 || height > 0.83 ? param(wire, 'window') : param(target, 'ratio')
  }
  function project(wave, link) {
    const enabled = link.on && link.depth
    return {
      reading: fmt(wave.clockHz) + ' Hz',
      relative: fmt(wave.hz / wave.clockHz, 3) + '×',
      resets: enabled ? marks(wave.crossings, wave.span) : '',
      edges: enabled && link.window ? outline(wave.window, wave.span) : ''
    }
  }
  function paint(state) {
    if (state.reading !== frequency.textContent) frequency.textContent = state.reading
    if (state.relative !== relative.textContent) {
      relative.textContent = state.relative
      reading.title = target.name + ' · ' + state.relative + ' the clock rate'
    }
    resets(state.resets)
    edges(state.edges)
  }
  return { controls, project, paint }
}
