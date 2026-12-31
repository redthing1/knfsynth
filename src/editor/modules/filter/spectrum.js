import { $, icon, pressed, span } from '../../fabric/elements.js'
import { freq } from '../../fabric/parameter.js'
import { fill, plotPoint } from '../../fabric/plot.js'
import { editor, part } from '../../workspace/context.js'
import { live, motion, refresh, focusMeters } from '../../workspace/live.js'
import { frequencyAt, frequencyPosition, stepPeak, strongestPeak } from '../../model/spectrum.js'
import { listenAcross } from '../../workspace/listen_path.js'
import { inspectSpectrum } from './history.js'
import { placeFrequency } from './placement.js'

const sweepHint = 'Hold M to sweep · Shift for input · ← → peaks'

// the combined graph follows the new ends when filters move or split.
function scope(target) {
  if (Array.isArray(target)) {
    return { key: 'response', first: target[0].id, last: target.at(-1).id }
  }
  return { key: target.id, first: target.id, last: target.id }
}

export function spectrumButton(target) {
  const { key, first } = scope(target)
  const active = () => editor.view.spectrum === key
  const name = 'Input and output spectrum · ' + (part(first) ? 'latest note' : 'mix') + ' · dBFS'
  const button = icon(
    name,
    'tone',
    () => {
      editor.view.spectrum = active() ? undefined : key
      refresh()
    },
    'icon spectrum-button'
  )
  button.title += ' · ' + sweepHint
  return live(button, () => pressed(button, active()))
}

// both signals share one absolute scale. a quiet output must stay quiet.
function draw(values) {
  let path = ''
  for (let i = 0; i < values.length; ++i) {
    const db = 20 * Math.log10(values[i])
    const y = Math.max(0.02, Math.min(1.04, (6 - db) / 78))
    path += plotPoint(i / (values.length - 1), y)
  }
  return path
}

function label(name, values, index) {
  if (index == null || !values) return name
  const db = Math.round(20 * Math.log10(values[index]))
  return name + ' ' + (db < -90 ? '—' : db)
}

// attach only to a logarithmic 20 Hz – 20 kHz plot. its editable response
// stays in front and the usual probe supplies the pointer position.
export function spectrumOverlay(plot, target, pitches, repaint, select) {
  const input = span('signal-in')
  const output = span('signal-out')
  const hz = span('')
  const key = span('signal-key', hz, input, output)
  let layer, current, history
  let offset = ''
  const range = scope(target)
  plot.spectrum = range
  const placement = pitches && placeFrequency(plot, pitches, Array.isArray(target), () => current)
  let listen, title

  function sweep(active) {
    if (active === plot.classList.contains('measuring')) return
    plot.classList.toggle('measuring', active)
    if (active) {
      title = plot.title
      plot.title = title + ' · ' + sweepHint + (placement ? ' · Enter to set frequency' : '')
      listen ??= listenAcross(plot, { id: range.last }, 'frequency', {
        before: { id: range.first, band: 'frequencyIn' },
        at: frequencyAt,
        current: () => strongestPeak(current),
        select(hz) {
          placement?.select(hz)
          select(frequencyPosition(hz))
        },
        accept: placement?.accept,
        step: (hz, direction, before) => stepPeak(current, hz, direction, before)
      })
    } else plot.title = title
    listen(active)
  }

  function update(data) {
    if (current === data) return
    current = data
    if (data && !layer) {
      const area = plot.trace('signal-area')
      const before = plot.trace('signal-before')
      const after = plot.trace('signal-after')
      plot.svg.prepend(area.element, after.element, before.element)
      layer = { area, before, after }
    }
    if (layer) {
      const path = data ? draw(data.output) : ''
      layer.area(path ? fill(path) : '')
      layer.before(data ? draw(data.input) : '')
      layer.after(path)
    }
    return true
  }

  function inspect(data, ms) {
    const changed = range.frozen !== !!data
    range.frozen = !!data
    offset = data ? (ms ? '−' : '') + ms + ' ms' : ''
    update(data)
    repaint()
    if (changed) focusMeters()
  }

  motion(plot, (info) => {
    if (range.frozen || editor.view.spectrum !== range.key) return
    const data = info.spectrum
    const here = data?.first === range.first && data.last === range.last
    const frame = here ? { ...data, pitches: placement?.capture(info) } : undefined
    if (frame) history ??= inspectSpectrum(inspect)
    if (history?.append(info.seconds, frame) && !history.node.isConnected) {
      $('.spectrum-button', plot.closest('.module')).before(history.node)
    }
    if (update(frame)) repaint()
  })

  return (value, x) => {
    const active = editor.view.spectrum === range.key
    sweep(active)
    if (!active) {
      history?.node.remove()
      history = undefined
      offset = ''
      range.frozen = false
      if (current) update()
      return false
    }
    const index = x == null || !current ? null : Math.round(x * (current.input.length - 1))
    const place = placement && plot.hasAttribute('data-heard')
    const frequency = x == null ? offset : freq(frequencyAt(x)) + (place ? ' ↵' : '')
    const before = label('In', current?.input, index)
    const after = label('Out', current?.output, index)
    if (hz.textContent !== frequency) hz.textContent = frequency
    if (hz.hidden !== !frequency) hz.hidden = !frequency
    if (input.textContent !== before) input.textContent = before
    if (output.textContent !== after) output.textContent = after
    if (key.parentNode !== value) value.replaceChildren(key)
    return true
  }
}
