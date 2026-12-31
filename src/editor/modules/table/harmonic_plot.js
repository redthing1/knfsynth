import { math } from '../../../host/wasm/module.js'
import { svg } from '../../fabric/plot.js'
import { fmt, freq } from '../../fabric/parameter.js'
import { amplitude, angle, binValue, levelAt, spectrumOf } from '../../model/harmonics.js'
import { clamp } from '../../model/patch.js'
import { editor, sounding } from '../../workspace/context.js'
import { followSelection } from '../../workspace/listening.js'
import { live, activePlot } from '../../workspace/live.js'
import { barTop } from '../drawing.js'
import { current, frameData, grid } from './actions.js'

export const wave = (m) => spectrumOf(frameData(m)[current(m)].samples)

// keep all bars editable, including harmonics cancelled during playback.
function harmonicMask(plot, m, v, bars) {
  const gains = new Float32Array(bars.length)
  plot.svg.append(...bars)
  let odd, combStep, offset
  function paint(info) {
    const amount = sounding(m, 'odd', info)
    const interval = sounding(m, 'combStep', info)
    if (amount === odd && interval === combStep && offset === v.left) return
    odd = amount
    combStep = interval
    offset = v.left
    const curve = math.combCurve({ odd, combStep }, offset, bars.length)
    for (let i = 0; i < bars.length; i++) {
      const gain = Math.hypot(curve[2 * i], curve[2 * i + 1])
      gains[i] = gain
      bars[i].style.fillOpacity = 0.2 + 0.8 * gain
    }
  }
  activePlot(plot, m, paint)
  return {
    update: () => paint(),
    describe(h) {
      const gain = gains[h - offset]
      if (!(gain < 0.9995)) return ''
      return gain < 0.0005 ? ' · muted by Comb' : ' · Comb ' + fmt(100 * gain) + '%'
    }
  }
}

function passband(plot, m, v, count) {
  const tint = () => {
    const cover = svg('rect', { class: 'harmonic-shade', y: 0, width: 0, height: 100 })
    plot.svg.append(cover)
    return (a, b, amount) => {
      cover.setAttribute('x', a)
      cover.setAttribute('width', b - a)
      cover.setAttribute('opacity', amount)
    }
  }
  const edge = tint(),
    above = tint()
  let pass
  let first
  const paint = (p) => {
    if (
      first === v.left &&
      p?.upper === pass?.upper &&
      p?.full === pass?.full &&
      p?.gain === pass?.gain
    ) {
      pass = p
      return
    }
    first = v.left
    pass = p
    const x = (h) => (p ? 360 * clamp((h - first + 1) / count) : 360)
    const full = x(p?.full),
      upper = x(p?.upper)
    edge(full, upper, p ? 0.82 * (1 - p.gain) : 0)
    above(upper, 360, 0.82)
  }
  activePlot(plot, m, (info) => paint(info?.passband?.[m.id]))
  return {
    update: () => paint(pass),
    describe(h) {
      if (!pass) return ''
      if (h > pass.upper) return ' · above range'
      return ' · ' + freq(pass.hz * h)
    }
  }
}

export function columns(plot, m, v, count, axis) {
  const phase = axis === angle
  const band = svg('rect', { class: 'partial-focus', height: 100, y: 0 })
  plot.svg.append(band)
  const bars = Array.from({ length: count }, (_, i) => {
    return svg('rect', {
      class: 'column',
      x: ((i + 0.12) * 360) / count,
      width: (360 * 0.76) / count
    })
  })
  const mask = harmonicMask(plot, m, v, bars)
  const playing = passband(plot, m, v, count)
  const before = plot.trace('harmonic-before')
  let showing = false
  let cached,
    left,
    first = v.i,
    last = v.last,
    aligned = grid(m).blend === 'aligned'
  live(plot, () => {
    const s = wave(m)
    const zero = grid(m).blend === 'aligned'
    if (
      cached &&
      (cached.samples !== s.samples || first !== v.i || last !== v.last || aligned !== zero)
    ) {
      first = v.i
      last = v.last
      aligned = zero
      followSelection(m, 'harmonics')
    }
    mask.update()
    playing.update()
    const start = clamp(v.i - v.left, 0, count)
    const end = clamp(v.last + 1 - v.left, 0, count)
    band.setAttribute('x', (start * 360) / count)
    band.setAttribute('width', ((end - start) * 360) / count)
    plot.text(phase && zero ? 'Zero phase · playback ignores phase' : '')
    if (!editor.session.pending && showing) {
      before('')
      showing = false
    }
    if (
      editor.session.pending &&
      !showing &&
      cached &&
      cached.samples !== s.samples &&
      first !== last
    ) {
      let ticks = ''
      const width = 360 / count
      for (let i = start; i < end; i++) {
        const y = barTop(axis.position(binValue(cached, axis, v.left + i)))
        ticks += 'M' + (i + 0.05) * width + ' ' + y + 'h' + width * 0.9
      }
      before(ticks)
      showing = true
    }
    if (cached === s && left === v.left) return
    cached = s
    left = v.left
    const floor = phase ? 50 : 98
    for (let i = 0; i < count; i++) {
      const h = left + i,
        bar = bars[i]
      const top = barTop(axis.position(binValue(s, axis, h)))
      bar.setAttribute('y', Math.min(top, floor))
      bar.setAttribute('height', Math.max(0.65, Math.abs(top - floor)))
      bar.classList.toggle('upper', (h & (h - 1)) === 0)
      if (phase) bar.style.opacity = 0.2 + 0.8 * amplitude.position(levelAt(s, h))
    }
  })
  return { describe: (h) => playing.describe(h) + mask.describe(h) }
}
