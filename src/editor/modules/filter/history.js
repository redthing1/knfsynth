import { icon, mark, row, span } from '../../fabric/elements.js'
import { captureDrag } from '../../fabric/input.js'
import { svg } from '../../fabric/plot.js'
import { symbol } from '../../fabric/symbols.js'
import { SpectrumHistory } from '../../model/spectrum_history.js'

export function inspectSpectrum(show) {
  const history = new SpectrumHistory()
  const graphic = svg('svg', {
    viewBox: '0 0 100 16',
    preserveAspectRatio: 'none',
    'aria-hidden': true
  })
  const envelope = svg('path')
  graphic.append(envelope)
  const head = span('spectrum-marker')
  const timeline = mark(span('spectrum-strip', graphic, head), 'Drag to inspect recent sound')
  timeline.setAttribute('role', 'slider')
  timeline.setAttribute('aria-valuemin', 0)
  timeline.tabIndex = 0
  const resume = icon('Pause spectrum', 'pause', () =>
    select(history.selected ? -1 : history.pauseIndex)
  )
  const node = row('spectrum-history', timeline, resume)
  head.hidden = true

  function readout() {
    const i = history.index < 0 ? history.length - 1 : history.index
    const ms = Math.round(1000 * (history.frames.at(-1).time - history.frames[i].time))
    timeline.setAttribute('aria-valuenow', i)
    timeline.setAttribute('aria-valuetext', history.selected ? ms + ' ms back' : 'Live')
    return ms
  }

  function select(index) {
    const frame = history.select(index)
    const ms = readout()
    if (head.hidden === !!frame) {
      head.hidden = !frame
      mark(resume, frame ? 'Resume live spectrum' : 'Pause spectrum')
      resume.replaceChildren(symbol(frame ? 'right' : 'pause'))
    }
    if (frame) head.style.left = history.position(history.index) * 100 + '%'
    show(frame?.data, ms)
  }

  function inspect(event) {
    const bounds = timeline.getBoundingClientRect()
    select(history.at((event.clientX - bounds.left) / bounds.width))
  }
  timeline.onpointerdown = (e) => {
    if (!e.isPrimary || e.button || e.ctrlKey) return
    timeline.focus({ preventScroll: true })
    captureDrag(timeline, e)
    inspect(e)
  }
  timeline.onpointermove = (e) => {
    if (timeline.hasPointerCapture(e.pointerId)) inspect(e)
  }
  timeline.onkeydown = (e) => {
    const last = history.length - 1
    const at = history.selected ? history.index : last
    const next = {
      ArrowLeft: Math.max(0, at - 1),
      ArrowRight: at + 1,
      Home: 0,
      End: last,
      Escape: -1,
      Enter: history.selected ? -1 : history.pauseIndex
    }[e.key]
    if (next === undefined) return
    e.preventDefault()
    e.stopPropagation()
    select(next)
  }

  function append(time, data) {
    if (!history.append(time, data)) return
    const path = history.frames.map(({ peak }, i) => {
      const x = 100 * history.position(i)
      const y = 1 + Math.min(13, -4 * Math.log10(Math.min(1, peak)))
      return (i ? 'L' + x.toFixed(2) : 'M0') + ' ' + y.toFixed(2)
    })
    envelope.setAttribute('d', path.join('') + 'H100V16H0Z')
    timeline.setAttribute('aria-valuemax', history.length - 1)
    readout()
    return true
  }

  return { node, append }
}
