import { math } from '../../host/wasm/module.js'
import { icon, pressed, row, span } from '../fabric/elements.js'
import { fmt, freq } from '../fabric/parameter.js'
import { editor } from '../workspace/context.js'

// keep the low harmonics in the same columns when playing across octaves.
// a third of the display remains for the upper series and FM sidebands.
const position = (ratio) => 0.01 + (0.98 * ratio) / (ratio + 6)
const guides =
  'M0 9H360M0 39H360M0 69H360' +
  [1, 2, 4, 8, 16, 32].map((r) => 'M' + (360 * position(r)).toFixed(2) + ' 0V100').join('')
const stem = (p) => 'M' + (360 * p.x).toFixed(2) + ' 99V' + p.y.toFixed(2)

function bars({ peaks, hz }) {
  const points = []
  let main
  for (let i = 0; i < peaks.length; i += 2) {
    const db = peaks[i + 1]
    if (db < -60) continue
    const ratio = peaks[i] / hz
    const x = position(ratio)
    const y = Math.max(1, 9 - 1.5 * db)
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
  return { points, main, path: points.map(stem).join('') }
}

// the meter can report an identical held note many times. keep the plotted
// points, since the next Wasm query already owns the sample buffer.
function reader() {
  let last, result
  return (frame, edited, { tone, inputs } = frame) => {
    const { rate, key, duration } = frame
    const nodes = [tone, ...inputs]
    if (
      !last ||
      // the drawing editors mutate their grid in place during a stroke.
      (edited && nodes.some((n) => n.cycles || n.frames)) ||
      last.rate !== rate ||
      last.key !== key ||
      last.duration !== duration ||
      last.nodes.length !== nodes.length ||
      nodes.some((n, i) => Object.keys(n).some((k) => n[k] !== last.nodes[i][k]))
    ) {
      result = bars(math.sourceSpectrum(tone, rate, inputs, key, duration))
      last = { rate, key, duration, nodes }
    }
    return result
  }
}

export function sourceSpectrum(plot, source, trace, before) {
  const id = source.id + '.peaks'
  const state = editor.view.frames
  const enabled = () => !!state[id]
  const measure = reader()
  const reference = reader()
  const grid = plot.trace('peak-grid')
  plot.svg.prepend(grid.element)
  const focus = plot.trace('peak-focus')
  const label = span('source-reading')
  const button = icon('Spectrum · ' + source.name, 'tone', toggle)
  const footer = row('wave-caption', label, button)
  let data, cursor
  function caption(text) {
    if (label.textContent === text) return
    label.textContent = text
    button.setAttribute('aria-description', text)
  }

  function select() {
    const nearest =
      cursor == null
        ? data.main
        : data.points.reduce(
            (a, b) => (Math.abs(b.x - cursor) < Math.abs(a.x - cursor) ? b : a),
            data.main
          )
    focus(nearest ? stem(nearest) : '')
    if (!nearest) return caption('Below −60 dB')
    const { ratio, hz, db } = nearest
    caption(fmt(ratio, 2) + '×  ' + freq(hz) + '  ' + fmt(db, 0) + ' dB')
  }

  function paint(frame, edited) {
    data = measure(frame, edited)
    trace(data.path)
    before?.(frame.dry ? reference(frame, edited, frame.dry).path : '')
    select()
  }

  function display() {
    pressed(button, enabled())
    plot.classList.toggle('source-spectrum', enabled())
    grid(enabled() ? guides : '')
    button.title = button.getAttribute('aria-label') + (enabled() ? ' · ← → peaks' : '')
  }

  function toggle() {
    if (enabled()) delete state[id]
    else state[id] = true
    data = cursor = null
    focus('')
    display()
    plot.reactive()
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
    const x = cursor ?? data.main.x
    const next =
      event.key === 'ArrowRight'
        ? data.points.find((p) => p.x > x)
        : data.points.findLast((p) => p.x < x)
    if (next) cursor = next.x
    select()
  })
  display()
  return { footer, enabled, paint, caption }
}
