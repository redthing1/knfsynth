import { referenceBpm } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { span } from '../fabric/elements.js'
import { canvas } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { dragAxis, pair, plotAxes } from '../workspace/controls.js'
import { timed, activePlot, plotChanges } from '../workspace/live.js'

export function dustStrip(m, { time, take } = {}) {
  const g = canvas('Rate ↔ · Scatter ↕', 'dust')
  const grid = g.trace('dust-beats')
  const skipped = take && g.trace('skipped-hits')
  const stems = g.trace('dust-stems')
  const tips = g.trace('main-line')
  const heard = g.trace('dust-hit')
  const cursor = g.trace('dust-head')

  // Position is the impact number plus progress to the next hit. Keep
  // enough of the past to see the one that just sounded.
  const fields = ['rate', 'scatter', 'seed', 'size', 'sync']
  if (take) fields.push([take, 'first'], [take, 'every'])
  const trace = plotChanges(m, fields, (model, _, position, bpm) => {
    const rate = bpm ? (model.rate * bpm) / referenceBpm : model.rate
    const periods = clamp(rate * 0.75, 4, 36)
    if (time) {
      const ms = (1000 * periods) / rate
      const label = ms >= 1000 ? +(ms / 1000).toFixed(2) + ' s' : Math.round(ms) + ' ms'
      if (time.textContent !== label) time.textContent = label
    }
    const now = Math.max(0, position)
    const hit = Math.floor(now)
    const first = Math.max(0, hit - 64)
    const count = model.sync ? hit - first + Math.ceil(periods) + 3 : 256
    const { offset, impacts } = math.dustImpacts(model, first, count)
    const step = 2 * (hit - first)
    let elapsed = (now - hit) * impacts[step + 1]
    for (let i = 1; i < step; i += 2) elapsed += impacts[i]
    const scale = 344 / periods
    const x = 8 + Math.min(78, elapsed * scale)
    let left = x - elapsed * scale
    let beats = ''
    if (model.sync) {
      for (let at = left - offset * scale; at < 356; at += scale) {
        if (at >= 4) beats += 'M' + at.toFixed(1) + ' 8V94'
      }
    }
    grid(beats)
    let lines = '',
      quiet = '',
      dots = '',
      active = ''
    for (let i = 0; i < impacts.length && left < 356; i += 2) {
      if (left >= 4) {
        const point = 'M' + left.toFixed(1) + ' ' + (91 - 78 * impacts[i]).toFixed(1)
        if (take && !math.playsHit(first + i / 2 + 1, model)) quiet += point + 'V91'
        else {
          lines += point + 'V91'
          if (position >= 0 && i === step) active = point + 'V91'
          else dots += point + 'v.01'
        }
      }
      left += impacts[i + 1] * scale
    }
    tips.element.style.strokeWidth = 2 + 2.5 * Math.sqrt(model.size)
    stems(lines)
    skipped?.(quiet)
    tips(dots)
    heard(active)
    cursor(position >= 0 ? 'M' + x + ' 3V97' : '')
  })
  timed(g, () => trace(null, -1))
  activePlot(g, m, (info) => trace(info, info?.cursor?.[m.id] ?? -1))
  dragAxis(g, m, 'Dust', 'rate', 'scatter')
  return g
}

export function dust(m, output) {
  const time = output ? null : span('axis-reading')
  const g = dustStrip(m, { time })
  const axes = plotAxes(m, 'rate', 'scatter', output || time)
  axes.append(pair(m, 'seed', 'Seed', true))
  return [g, axes]
}
