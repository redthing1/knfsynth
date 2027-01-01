import { math } from '../../../host/wasm/module.js'
import { row, short } from '../../fabric/elements.js'
import { canvas, curve } from '../../fabric/plot.js'
import { clamp } from '../../model/patch.js'
import { val } from '../../workspace/context.js'
import { bandRoute } from '../../workspace/groups.js'
import { tap } from '../../workspace/listening.js'
import { live } from '../../workspace/live.js'
import { openDrawing } from '../../workspace/navigation.js'
import { airBand } from '../air.js'
import { partialCurve } from './curve.js'
import { listening, spectrumMeter } from './spectrum.js'
import { measure } from './playback.js'
import { range } from './range.js'
import {
  state,
  data,
  height,
  frame,
  index,
  choose,
  reveal,
  number,
  values,
  listenPartials
} from './state.js'

// rotate one component in place without a JS to wasm call per sample.
function add(wave, level, phase, cycles) {
  if (!level) return
  const inc = cycles / (wave.length - 1)
  const c = math.sin(inc + 0.25),
    s = math.sin(inc)
  let x = level * math.sin(phase + 0.25),
    y = level * math.sin(phase)
  for (let k = 0; k < wave.length; k++) {
    wave[k] += x
    const last = x
    x = c * x - s * y
    y = c * y + s * last
  }
}

// Phase is easier to judge in a waveform. Reconstruct just the selected
// frame over one nominal period before filters and amplitude shaping.
function preview(m) {
  const g = canvas('Combined waveform · Shading shows noise level', 'bipolar bank-cycle')
  const spread = g.trace('air-spread')
  const draw = g.trace()
  return live(g, () => {
    const f = frame(m)
    const wave = new Float64Array(1025)
    let peak = 1e-8
    const { ratios, weights, gain, transpose, air } = measure(m)
    const noise = math.partialAir(air, 0)
    const tone = Math.sqrt(1 - noise)
    let variance = 0
    const heard = listening(m)
    const single = heard === 'partial' ? index(m) : -1
    for (let i = 0; i < ratios.length; i++) {
      if (single >= 0 && single !== i) continue
      if (heard !== 'band') add(wave, f.levels[i] * (1 - weights[i]), f.phases[i], ratios[i])
      if (heard !== 'rest') {
        const level = f.levels[i] * weights[i] * gain
        variance += 0.5 * level * level * noise
        add(wave, level * tone, f.phases[i], ratios[i] * transpose)
      }
    }

    // independent bands add in power. keep the pitched shape still.
    for (const sample of wave) peak = Math.max(peak, Math.abs(sample))
    const rms = Math.sqrt(variance)
    const scale = 0.46 / (peak + rms)
    const trace = (t) => 0.5 - scale * wave[Math.round(t * 1024)]
    const line = curve(1024, (_, t) => trace(t))
    if (rms) {
      const upper = curve(1024, (_, t) => trace(t) - scale * rms)
      const lower = curve(1024, (_, t) => trace(1 - t) + scale * rms, 1, 0)
      spread(upper + 'L' + lower.slice(1) + 'Z')
    } else spread('')
    draw(line)
  })
}

const levelCurve = (m) => partialCurve(m, 'Level', index, values.Level)
function bankLink(m) {
  const n = data(m).group.length
  const button = short('Edit partials', 'Edit ' + n + ' partials', () => openDrawing(m))
  button.dataset.drawingLink = ''
  if (data(m).points.length > 1) {
    live(button, (el) => {
      const label = 'Partial ' + number(index(m)) + ' / ' + n
      if (el.textContent !== label) el.textContent = label
    })
  }
  return row('bank-link', button, tap(m, 'band'), bandRoute(m, true))
}

function spectrumPlot(m, probe) {
  const detail = !!probe
  const moving = detail || data(m).points.length > 1
  const title = detail
    ? 'Select a partial · Faint lines show initial levels · M to listen'
    : moving
      ? 'Select a tone · Double-click to edit'
      : 'Edit partials'
  const spectrum = canvas(title, 'bars')
  const marker = moving && spectrum.handle('Partial', 'partial-line')
  const initial = detail && spectrum.trace('initial-level')
  const spread = spectrum.trace('air-bands')
  const line = spectrum.trace()
  const chosen = spectrum.trace('group-level')
  const size = data(m).group.length
  function render(levels, selected, { air, airWidth, fundamental, transpose }, attack) {
    const noise = math.partialAir(air, 0)
    const width = airWidth / (size * fundamental * transpose)
    let guide = '',
      dry = '',
      wet = '',
      bands = ''
    for (let i = 0; i < size; i++) {
      const plain = levels[i],
        group = selected[i]
      const total = 92 * height(plain + group)
      const bottom = (total * plain) / (plain + group || 1)
      const centre = (i + 0.5) / size
      const x = (360 * centre).toFixed(2)
      if (attack && attack[i] > plain + group)
        guide +=
          'M' + x + ' ' + (98 - total).toFixed(2) + 'V' + (98 - 92 * height(attack[i])).toFixed(2)
      if (bottom > 0.5) dry += 'M' + x + ' 98v-' + bottom.toFixed(2)
      if (total - bottom <= 0.5) continue
      if (noise) bands += airBand(centre, width, (98 - bottom) / 100, (total - bottom) / 100)
      wet += 'M' + x + ' ' + (98 - bottom).toFixed(2) + 'V' + (98 - total).toFixed(2)
    }

    // the level stays put while energy moves from the line to its band.
    spread.element.style.opacity = Math.sqrt(noise)
    chosen.element.style.opacity = Math.sqrt(1 - noise)
    if (initial) initial(guide)
    spread(bands)
    line(dry)
    chosen(wet)
  }
  const at = (x) => clamp(Math.floor(size * x), 0, size - 1)
  listenPartials(spectrum, m, at)
  const rest = spectrumMeter(
    m,
    spectrum,
    () => (detail ? frame(m).at : val(m, 'seek') * 0.01),
    render,
    probe
  )
  live(spectrum, () => {
    rest()
    if (!marker) return
    if (!detail) return marker((index(m) + 0.5) / size, 0)
    const { first, last } = range(state(m))
    marker((first + last + 1) / (2 * size), 0)
    marker.element.style.width = first === last ? '' : (100 * (last - first + 1)) / size + '%'
  })
  if (!moving) {
    spectrum.onclick = () => openDrawing(m)
    return spectrum
  }
  spectrum.onclick = (e) => {
    const box = spectrum.getBoundingClientRect()
    const i = at((e.clientX - box.left) / box.width)
    choose(m, i)
    if (detail) reveal(m, i)
  }
  if (detail) return spectrum
  spectrum.ondblclick = () => openDrawing(m)
  return spectrum
}

function overview(m) {
  const spectrum = spectrumPlot(m)
  return data(m).points.length > 1 ? row('partial-overview', spectrum, levelCurve(m)) : spectrum
}

export { spectrumPlot, bankLink, overview as bankOverview, preview, levelCurve }
