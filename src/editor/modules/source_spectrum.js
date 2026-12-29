import { peakControls } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { icon, pressed, row, short, span, mark } from '../fabric/elements.js'
import { fmt, freq } from '../fabric/parameter.js'
import { incoming } from '../model/patch.js'
import { editor, val } from '../workspace/context.js'
import { refresh } from '../workspace/live.js'
import { level, nearest, peakEditor, position } from './peak.js'

const guides =
  [0, -20, -40].map((db) => 'M0 ' + 100 * level(db) + 'H360').join('') +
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
  return { hz, points, main, path: points.map(stem).join('') }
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
  const value = span('reading-value')
  const detail = span('reading-detail')
  label.append(value, detail)
  const button = icon('Spectrum · ' + source.name, 'tone', () => setMode(!enabled()))
  const editing = () => state[id] === 'edit'
  const edit = short('Edit peak · ' + source.name, 'Peak', () => setMode(editing() ? true : 'edit'))
  const footer = row('wave-caption', label, edit, button)
  const linked = incoming(editor.session.p, source.id, 'peakGain').length > 0
  let data, cursor, centre, band, ordinary, hint

  function caption(text, extra = '') {
    edit.hidden = !enabled() && !linked && !val(source, 'peakGain')
    if (value.textContent === text && detail.textContent === extra) return
    value.textContent = text
    detail.textContent = extra
    label.title = text + extra
    button.setAttribute('aria-description', label.title)
  }

  function select() {
    const at = editing() && cursor == null ? position(centre) : cursor
    const point = nearest(data, at)
    if (editing() && cursor == null && (!point || Math.abs(point.x - at) > 0.012)) {
      focus('')
      return caption(fmt(centre, 2) + '×  ' + freq(centre * data.hz))
    }
    focus(point ? stem(point) : '')
    if (!point) return caption('Below −60 dB')
    const { ratio, hz, db } = point
    caption(fmt(ratio, 2) + '×  ' + freq(hz), '  ' + fmt(db, 0) + ' dB')
  }

  function paint(frame, edited) {
    data = measure(frame, edited)
    trace(data.path)
    let dry = frame.dry
    if (editing()) {
      const { tone, inputs, rate } = frame
      dry = tone.peakGain ? { tone: { ...tone, peakGain: 0 }, inputs } : null
      centre = tone.peakRatio
      band.paint(tone, data.hz / rate)
    }
    if (!dry) before('')
    else {
      const ref = reference(frame, edited, dry)
      before(
        editing()
          ? ref.points
              .map((p) => 'M' + (360 * p.x - 2.5).toFixed(2) + ' ' + p.y.toFixed(2) + 'h5')
              .join('')
          : ref.path
      )
    }
    select()
  }

  function display() {
    pressed(button, enabled())
    pressed(edit, editing())
    plot.classList.toggle('source-spectrum', enabled())
    grid(enabled() ? guides : '')
    button.title = button.getAttribute('aria-label') + (enabled() ? ' · ← → peaks' : '')
    plot.classList.toggle('peak-open', editing())
    mark(plot, editing() ? 'Harmonic ↔ · Gain ↕ · Shift for fine' : hint)
    if (editing() && !band) band = peakEditor(plot, source, ordinary, editing)
    band?.show()
  }

  function setMode(mode) {
    if (mode === state[id]) return
    if (mode) state[id] = mode
    else delete state[id]
    data = cursor = null
    focus('')
    display()
    refresh()
  }

  plot.attachFields = (body, fields) => {
    ordinary = fields
    hint = plot.title
    body.showField = (key) => {
      if (Object.hasOwn(peakControls, key)) setMode('edit')
      else if (editing() && ordinary.querySelector('[data-control$=".' + key + '"]')) setMode(true)
    }
    display()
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
    const x = cursor ?? (editing() ? position(centre) : data.main.x)
    const next =
      event.key === 'ArrowRight'
        ? data.points.find((p) => p.x > x)
        : data.points.findLast((p) => p.x < x)
    if (next) cursor = next.x
    select()
  })
  return { footer, enabled, paint, caption, editing, begin: (point) => band.begin(data, point) }
}
