import { math } from '../../host/wasm/module.js'
import { followScan, groupPath } from '../../knf/patch/catalog.js'
import { frameCount } from '../../knf/patch/cycles.js'
import { row } from '../fabric/elements.js'
import { canvas, plotPoint, svg } from '../fabric/plot.js'
import { amplitude, harmonicRange, levelAt, spectrumOf } from '../model/harmonics.js'
import { mainPath } from '../model/scans.js'
import { waveAt } from '../model/wavetable.js'
import { harmonicAxis } from '../modules/harmonic_axis.js'
import { cycleTrace } from '../modules/table/spectrum.js'
import { segments } from '../workspace/controls.js'

export function waveOptions(tables, spec, change) {
  const modes = tables.some((t) => t.blend === 'aligned')
    ? spec.options.filter((name) => name !== 'Phase')
    : spec.options
  const mode = segments('Borrow waves', modes, modes[0], update)
  const tools = row('borrow-waves', mode)
  let range, label
  if (tables.every((t) => t.group)) {
    const [first, last] = tables[0].group
    const equal = tables.every((t) => t.group[0] === first && t.group[1] === last)
    label = equal ? 'H ' + harmonicRange(first, last) : 'Group'
    range = segments('Change harmonics', ['All', label, 'Rest'], 'All', update)
    tools.append(range)
  }
  function option() {
    return {
      mode: modes[mode.parameter.value],
      side: range && [undefined, 'Group', 'Rest'][range.parameter.value]
    }
  }
  function update() {
    change(option())
  }
  function monitor() {
    if (option().side === 'Group') return { band: 'band', name: label }
    if (option().side === 'Rest') return { band: 'rest', name: 'Rest' }
  }
  return { tools, option, monitor }
}

// Inspect the two heads at their starting positions, before phase bending
// and external inputs. Audition runs through the instrument's actual path.
function atHead(m) {
  const { cycles, groupClock } = m
  function start(keys) {
    const end = m[keys.clock] !== 3 && m[keys.reverse]
    const x = m[end ? keys.end : keys.seek]
    const y = m[end ? keys.endRow : keys.row]
    return spectrumOf(waveAt(cycles, x * 0.01, y * 0.01))
  }
  const wave = start(mainPath)
  const bins = wave.bins.slice()
  if (cycles.group && groupClock !== followScan) {
    const other = start(groupPath)
    const [a, b] = cycles.group
    bins.set(other.bins.subarray(2 * a, 2 * (b + 1)), 2 * a)
  }
  if (cycles.blend === 'aligned') {
    for (let i = 2; i < bins.length; i += 2) {
      bins[i + 1] = -Math.hypot(bins[i], bins[i + 1])
      bins[i] = 0
    }
  }
  return spectrumOf(Array.from(math.cycleFromSpectrum(bins)))
}

function harmonics(wave, option, group, left, count) {
  const phase = option.mode === 'Phase'
  const plot = canvas(phase ? 'Phase' : 'Level', 'borrow-spectrum')
  if (option.side) {
    const start = Math.max(0, (group[0] - left) / count)
    const end = Math.min(1, (group[1] - left + 1) / count)
    const shade = (a, b) =>
      plot.svg.append(svg('rect', { x: a * 360, width: (b - a) * 360, height: 100 }))
    if (option.side === 'Group') shade(start, end)
    else {
      shade(0, start)
      shade(end, 1)
    }
  }
  if (phase) plot.trace('base-line')('M0 50H360')
  let changed = '',
    retained = ''
  for (let h = left; h < wave.size && h < left + count; h++) {
    const x = (h - left + 0.5) / count
    const value = amplitude.position(levelAt(wave, h))
    if (!value) continue
    const y = phase ? 0.5 - (0.47 * wave.phase(h)) / 180 : 0.97 - 0.94 * value
    const bar = plotPoint(x, phase ? 0.5 : 0.97, true) + plotPoint(x, y)
    const inside = group && h >= group[0] && h <= group[1]
    if (option.side && (option.side === 'Group') !== !!inside) retained += bar
    else changed += bar
  }
  plot.trace('retained')(retained)
  plot.trace()(changed)
  return plot
}

export function wavePlots(pair, at, option) {
  const waves = pair.map(atHead)
  const group = pair[0].cycles.group
  const [first, last] = group || [0, 0]
  const upper = Math.max(...waves.map((w) => w.size - 1))
  const count = Math.min(64, Math.max(32, last - first + 9), upper)
  const left = Math.max(1, Math.min(first - 4, upper - count + 1, last - count + 5))
  let scale = 1
  for (const wave of waves) for (const v of wave.samples) scale = Math.max(scale, Math.abs(v))
  return waves.map((wave, i) => {
    const cycles = pair[i].cycles
    const trace = canvas('Wave')
    cycleTrace(trace)(wave.samples, scale)
    const axis = harmonicAxis(count, () => ({ left, first, last }), 'Harmonics')
    const plot = row('borrow-cycle', trace, harmonics(wave, option, group, left, count), axis)
    const rows = cycles.rows.length
    const n = frameCount(cycles)
    const label = (rows > 1 ? rows + ' rows · ' : '') + n + (n === 1 ? ' frame' : ' frames')
    return { plot, label }
  })
}
