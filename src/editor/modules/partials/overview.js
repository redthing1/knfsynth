import { math } from '../../../host/wasm/module.js'
import { row, short } from '../../fabric/elements.js'
import { canvas, curve } from '../../fabric/plot.js'
import { clamp } from '../../model/patch.js'
import { editor, val, part, signal } from '../../workspace/context.js'
import { bandRoute } from '../../workspace/groups.js'
import { listenAcross } from '../../workspace/listen_path.js'
import { tap } from '../../workspace/listening.js'
import { cursor, live, triggerAge } from '../../workspace/live.js'
import { openDrawing } from '../../workspace/navigation.js'
import { partialCurve } from './curve.js'
import { measure } from './playback.js'
import { data, height, frame, index, choose, number, values } from './state.js'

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

function listening(m) {
  const s = editor.session
  return s.monitor === m.id ? s.band : ''
}

// Phase is easier to judge in a waveform. Reconstruct just the selected
// frame over one nominal period before filters and amplitude shaping.
function preview(m) {
  const g = canvas('Combined waveform', 'bipolar bank-cycle')
  const draw = g.trace()
  return live(g, () => {
    const f = frame(m)
    const wave = new Float64Array(1025)
    let peak = 1e-8
    const { ratios, weights, gain, transpose } = measure(m)
    const heard = listening(m)
    const single = heard === 'partial' ? index(m) : -1
    for (let i = 0; i < ratios.length; i++) {
      if (single >= 0 && single !== i) continue
      if (heard !== 'band') add(wave, f.levels[i] * (1 - weights[i]), f.phases[i], ratios[i])
      if (heard !== 'rest')
        add(wave, f.levels[i] * weights[i] * gain, f.phases[i], ratios[i] * transpose)
    }
    for (const sample of wave) peak = Math.max(peak, Math.abs(sample))
    draw(curve(1024, (_, t) => 0.5 - (0.46 * wave[Math.round(t * 1024)]) / peak))
  })
}

const levelCurve = (m) => partialCurve(m, 'Level', index, values.Level)
function bankLink(m) {
  const n = data(m).group.length
  const button = short('Edit partials', 'Edit ' + n + ' partials', () => openDrawing(m))
  if (data(m).points.length > 1) {
    live(button, (el) => {
      const label = 'Partial ' + number(index(m)) + ' / ' + n
      if (el.textContent !== label) el.textContent = label
    })
  }
  return row('bank-link', button, tap(m, 'band'), bandRoute(m, true))
}

// the two decay clocks come from the playing source. extrapolate only
// between meter ticks, including a live change of the group's time scale.
function ringMeter(m, node, render) {
  const owner = part(m.id)
  let previous
  cursor(node, (info, elapsed) => {
    const now = triggerAge(info, owner) >= 0
    if (!now) {
      if (previous) render()
    } else {
      const times = info.decay?.[m.id]
      const step = (elapsed * 100) / signal(owner.amp, 'duration', info.controls)
      if (times)
        render(
          info,
          Math.max(0, times.age + step),
          Math.max(0, times.selected + step / signal(m, 'life', info.controls))
        )
      else if (previous !== info) render(info)
    }
    previous = now ? info : null
  })
  return () => {
    if (!previous) render()
  }
}

function spectrumPlot(m, detail = false) {
  const moving = detail || data(m).points.length > 1
  const title = detail
    ? 'Each bar is one tone · Green marks the group'
    : moving
      ? 'Select a tone · Double-click to edit'
      : 'Edit partials'
  const spectrum = canvas(title, 'bars')
  const marker = moving && spectrum.handle('Partial', 'partial-line')
  const line = spectrum.trace()
  const chosen = spectrum.trace('group-level')
  const size = data(m).group.length
  const values = new Float64Array(size * 2)
  const shifted = new Float64Array(size * 2)
  const start = () => val(m, 'seek') * 0.01
  function render(info, age = 0, selected = 0) {
    const t = info?.cursor?.[m.id] ?? start()
    const { weights, gain, times } = measure(m, info, t)
    const heard = listening(m)
    const { points, rings } = data(m)
    math.spectrum(points, t, values)
    const groupValues = times ? math.spectrum(points, times, shifted) : values
    let dry = '',
      wet = ''
    for (let i = 0; i < size; i++) {
      const amp = Math.hypot(values[i * 2], values[i * 2 + 1])
      const upper = times ? Math.hypot(groupValues[i * 2], groupValues[i * 2 + 1]) : amp
      const ring = rings?.[i]
      const plain =
        heard === 'band' ? 0 : amp * (1 - weights[i]) * (ring ? math.retention(age, ring) : 1)
      const group =
        heard === 'rest'
          ? 0
          : upper * weights[i] * gain * (ring ? math.retention(selected, ring) : 1)
      const total = 92 * height(plain + group)
      const bottom = (total * plain) / (plain + group || 1)
      const x = ((360 * (i + 0.5)) / size).toFixed(2)
      if (bottom > 0.5) dry += 'M' + x + ' 98v-' + bottom.toFixed(2)
      if (total - bottom > 0.5)
        wet += 'M' + x + ' ' + (98 - bottom).toFixed(2) + 'V' + (98 - total).toFixed(2)
    }
    line(dry)
    chosen(wet)
  }
  const at = (x) => clamp(Math.floor(size * x), 0, size - 1)
  listenAcross(spectrum, m, 'partial', { at, current: () => index(m), select: (i) => choose(m, i) })
  const rest = ringMeter(m, spectrum, render)
  live(spectrum, () => {
    rest()
    if (marker) marker((index(m) + 0.5) / size, 0)
  })
  if (!moving) {
    spectrum.onclick = () => openDrawing(m)
    return spectrum
  }
  spectrum.onclick = (e) => {
    const box = spectrum.getBoundingClientRect()
    choose(m, at((e.clientX - box.left) / box.width))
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
