import { math } from '../../host/wasm/module.js'
import { fmt, freq } from '../fabric/parameter.js'
import { val } from '../workspace/context.js'
import { listenAcross } from '../workspace/listen_path.js'
import { followSelection } from '../workspace/listening.js'
import { sourceTrace } from './source_trace.js'
import { harmonic, level, nearest, position } from './peak.js'

const guides =
  [0, -20, -40].map((db) => 'M0 ' + 100 * level(db) + 'H360').join('') +
  [1, 2, 4, 8, 16, 32].map((r) => 'M' + (360 * position(r)).toFixed(2) + ' 0V100').join('')
const stem = (p) => 'M' + (360 * p.x).toFixed(2) + ' 99V' + p.y.toFixed(2)

function bars({ peaks, hz, pitch }, clock) {
  const points = []
  let main
  for (let i = 0; i < peaks.length; i += 2) {
    const db = peaks[i + 1]
    if (db < -60) continue
    const ratio = peaks[i] / hz
    const x = position(ratio)
    const y = 100 * level(db)
    const point = { x, y, db, ratio, hz: peaks[i] }

    // at the top of the scale several overtones can share one pixel.
    const last = points.at(-1)
    if (last && x - last.x < 0.012) {
      if (last.db >= db) continue
      points.pop()
    }
    points.push(point)
    if (!main || main.db < db) main = point
  }
  return { hz, pitch, scale: pitch / hz, clock, points, main, path: points.map(stem).join('') }
}

function spectrum({ tone, rate, inputs, key, duration, clock }) {
  return bars(math.sourceSpectrum(tone, rate, inputs, key, duration, clock), clock)
}

export function sourceSpectrum(plot, source, trace, before, button, caption) {
  const measure = sourceTrace(spectrum)
  const reference = sourceTrace(spectrum)
  const grid = plot.trace('peak-grid')
  plot.svg.prepend(grid.element)
  const focus = plot.trace('peak-focus')
  let data, cursor, centre, band

  function at(x) {
    const point = data && nearest(data, x)
    return point ? harmonic(point.ratio) / data.scale : val(source, 'peakRatio')
  }
  const current = () => at(cursor ?? (band && data ? position(centre) : null))
  function hear(ratio) {
    if (!data) return
    cursor = position(ratio * data.scale)
    select()
  }
  const sweep = listenAcross(plot, source, 'peak', { current, at, select: hear })
  const keys = listenAcross(button, source, 'peak', { current, at: current, select: hear })

  function show(on, editor) {
    sweep(on)
    keys(on)
    if (!on) data = null
    cursor = null
    band = editor
    focus('')
    grid(on ? guides : '')
    plot.classList.toggle('source-spectrum', on)
    plot.classList.toggle('peak-open', !!band)
    button.title = button.getAttribute('aria-label') + (on ? ' · ← → peaks · M to listen' : '')
  }

  function select() {
    const at = band && cursor == null ? position(centre) : cursor
    const point = nearest(data, at)
    const prefix = data.clock ? 'Clock ' : ''
    if (band && cursor == null && (!point || Math.abs(point.x - at) > 0.012)) {
      focus('')
      return caption(prefix + fmt(centre, 2) + '×  ' + freq(centre * data.hz))
    }
    focus(point ? stem(point) : '')
    if (!point) return caption('Below −60 dB')
    const { ratio, hz, db } = point
    caption(prefix + fmt(harmonic(ratio), 2) + '×  ' + freq(hz), '  ' + fmt(db, 0) + ' dB')
  }

  function paint(frame, edited) {
    data = measure(frame, edited)
    trace(data.path)
    let dry = frame.dry
    if (band) {
      const { tone, inputs, rate } = frame
      dry = tone.peakGain ? { tone: { ...tone, peakGain: 0 }, inputs } : null
      centre = tone.peakRatio * data.scale
      band.paint(tone, data.pitch / rate, data.scale)
    }
    if (!dry) before('')
    else {
      const ref = reference({ ...frame, ...dry }, edited)
      if (band)
        ref.ticks ??= ref.points
          .map((p) => 'M' + (360 * p.x - 2.5).toFixed(2) + ' ' + p.y.toFixed(2) + 'h5')
          .join('')
      before(band ? ref.ticks : ref.path)
    }
    select()
  }

  plot.addEventListener('pointermove', (event) => {
    if (!data || event.buttons) return
    const box = plot.getBoundingClientRect()
    cursor = (event.clientX - box.left) / box.width
    select()
  })
  function release() {
    cursor = null
    if (data) select()
  }
  for (const type of ['pointerdown', 'pointerleave']) plot.addEventListener(type, release)
  button.addEventListener('blur', release)
  button.addEventListener('keydown', (event) => {
    if (!data?.main || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    // detuning can move a stem on either side of the cursor between
    // two keystrokes. step from the highlighted stem, not the old x.
    const at = cursor ?? (band ? position(centre) : data.main.x)
    const selected = nearest(data, at)
    const x = band && cursor == null && Math.abs(selected.x - at) > 0.012 ? at : selected.x
    const next =
      event.key === 'ArrowRight'
        ? data.points.find((p) => p.x > x)
        : data.points.findLast((p) => p.x < x)
    if (!next) return
    cursor = next.x
    select()
    followSelection(source, 'peak', current())
  })
  return { show, paint, begin: (point, opening) => band.begin(data, point, opening) }
}
