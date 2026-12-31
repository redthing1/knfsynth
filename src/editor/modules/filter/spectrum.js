import { icon, pressed, span } from '../../fabric/elements.js'
import { freq } from '../../fabric/parameter.js'
import { fill, plotPoint } from '../../fabric/plot.js'
import { editor, part } from '../../workspace/context.js'
import { live, motion, refresh } from '../../workspace/live.js'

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
export function spectrumOverlay(plot, target, repaint) {
  const input = span('signal-in')
  const output = span('signal-out')
  const hz = span('')
  const key = span('signal-key', hz, input, output)
  let layer, current
  const range = scope(target)
  plot.spectrum = range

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

  motion(plot, (info) => {
    const data = info.spectrum
    const here = data?.first === range.first && data.last === range.last
    if (update(here && editor.view.spectrum === range.key ? data : undefined)) repaint()
  })

  return (value, x) => {
    const active = editor.view.spectrum === range.key
    plot.classList.toggle('measuring', active)
    if (!active) {
      if (current) update()
      return false
    }
    const index = x == null || !current ? null : Math.round(x * (current.input.length - 1))
    const frequency = x == null ? '' : freq(20 * 1000 ** x)
    const before = label('In', current?.input, index)
    const after = label('Out', current?.output, index)
    if (hz.textContent !== frequency) hz.textContent = frequency
    if (hz.hidden !== (x == null)) hz.hidden = x == null
    if (input.textContent !== before) input.textContent = before
    if (output.textContent !== after) output.textContent = after
    if (key.parentNode !== value) value.replaceChildren(key)
    return true
  }
}
