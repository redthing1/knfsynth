import { div, row, span } from '../fabric/elements.js'
import { midi } from '../fabric/parameter.js'
import { canvas, svg } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { editor, get, param, part, soundingPitch, val } from '../workspace/context.js'
import { drag, number, plotField } from '../workspace/controls.js'
import { listenLabel } from '../workspace/listen_path.js'
import { listenInput } from '../workspace/listen_input.js'
import { live, motion } from '../workspace/live.js'
import { read, showParam } from '../workspace/readout.js'

const count = 24
const center = (i) => (i + 0.5) / count
const dark = new Set([1, 3, 6, 8, 10])

export function soundboardBody(m) {
  const owner = part(m.id)
  const from = get(m.listen)
  const offset = param(m, 'shift')
  const root = () => val(m, 'root')
  const end = live(span('board-end'), (n) => (n.textContent = '– ' + midi(root() + count - 1)))
  const heading = row(
    'detector-input',
    span('receive-from', 'From'),
    listenInput(m),
    span('board-start', 'Low'),
    number(m, 'root', { arrows: true }),
    end
  )
  const plot = listenLabel(
    canvas('Drag the pickup · M for output · Shift for input', 'board-wires'),
    m
  )
  const tracks = []
  const caption = span('board-caption')
  const labels = []
  for (let i = 0; i < count; i++) {
    const x = 360 * center(i)
    const lane = svg('rect', {
      x: x - 5.5,
      y: 6,
      width: 11,
      height: 86,
      rx: 2,
      class: 'wire-track'
    })
    const hair = svg('rect', {
      x: x - 1.5,
      y: 6,
      width: 3,
      height: 86,
      rx: 1.5,
      class: 'wire-meter'
    })
    const pickup = svg('path', { d: 'M' + (x - 5) + ' 5h10l-5 13Z', class: 'wire-pickup' })
    plot.svg.append(lane, hair, pickup)
    tracks.push({ lane, hair, pickup })
    const tag = span('wire-key')
    tag.style.left = 100 * center(i) + '%'
    labels.push(tag)
    caption.append(tag)
  }
  const marker = plot.trace('wire-mic')
  const message = from ? 'Hold a key and drag' : 'Choose an input'
  const hint = span('wire-help', message)
  plot.append(hint)
  let last
  function paint(info) {
    const meters = info?.outlets?.[m.id]
    const base = root()
    const position = info?.cursor?.[m.id]
    const x =
      360 *
      center(
        position != null
          ? position * (count - 1)
          : clamp(soundingPitch(owner, info) + offset.value - base, 0, count - 1)
      )
    marker('M' + x.toFixed(2) + ' 5V95')
    hint.hidden = position != null || !!meters?.some((x) => x > 0)
    for (const [i, { lane, hair, pickup }] of tracks.entries()) {
      const key = base + i
      const raised = dark.has(key % 12)
      lane.classList.toggle('black', raised)
      const loudness = clamp(1 + Math.log10(Math.max(meters?.[i] || 0, 1e-4)) / 4)
      const selected = meters?.[count + i] || 0
      hair.setAttribute('height', (86 * loudness).toFixed(2))
      hair.setAttribute('y', (92 - 86 * loudness).toFixed(2))
      pickup.style.opacity = selected.toFixed(2)
      lane.classList.toggle('lit', selected > 0.08)
      const label = labels[i]
      label.classList.toggle('lit', selected > 0.08)
      const name = raised ? '' : midi(key).replace(/^([D-GAB])-?\d+$/, '$1')
      if (label.textContent !== name) label.textContent = name
    }
  }
  live(plot, () => paint(last))
  motion(plot, (info) => {
    last = info
    paint(info)
  })
  plotField(plot, m, () => 'shift')
  drag(
    plot,
    'Move the microphone',
    () => ({ origin: soundingPitch(owner, editor.audio?.info) - root() }),
    ({ x, ev }, { origin }) => {
      const p = clamp(x * count - 0.5, 0, count - 1)
      offset.set((ev.shiftKey ? p : Math.round(p)) - origin)
      showParam(offset)
    },
    () => read()
  )
  return div('module-content receive-display board-display', heading, plot, caption)
}
