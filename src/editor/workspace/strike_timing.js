import { defs } from '../../knf/patch/catalog.js'
import { relativeMotion } from '../fabric/adjustment.js'
import { number } from '../fabric/controls.js'
import { div, gap, pressed, row, short, textButton } from '../fabric/elements.js'
import { captureDrag } from '../fabric/input.js'
import { Parameter } from '../fabric/parameter.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { pullTime, tightening, warp } from '../model/strike_timing.js'
import { acceptChoice, audition } from './audition.js'
import { editor } from './context.js'
import { say } from './messages.js'

function roll({ points, start, span }, tighten) {
  const plot = canvas('Drag a hit to bend the timing', 'roll-timing')
  const guide = plot.trace('gate-line')
  const stems = plot.trace()
  const dots = points.map(() => plot.handle())
  const peak = Math.max(0.01, ...points.map((p) => p.level))
  const width = 0.92
  const x = (t) => (1 - width) / 2 + t * width
  const stem = (t, y) => plotPoint(x(t), y, true) + 'V90'
  guide(points.map((p) => stem(p.x, 0.07)).join(''))

  let times, drag
  function draw(changes) {
    times = points.map((p) => (changes.has(p.at) ? (changes.get(p.at) - start) / span : p.x))
    stems(
      points
        .map((p, i) => {
          const y = 0.79 - (0.65 * p.level) / peak
          dots[i](x(times[i]), y)
          return stem(times[i], y)
        })
        .join('')
    )
  }

  // Pick the nearest movable onset. Keep it under the finger even when
  // the bend starts with swing, or a stack has collapsed into a single mark.
  plot.onpointerdown = (e) => {
    if (!e.isPrimary || e.button || e.ctrlKey) return
    e.preventDefault()
    const rect = plot.getBoundingClientRect()
    const distance = (i) => Math.abs(x(times[i]) * rect.width + rect.x - e.clientX)
    let i = 1
    for (let j = 2; j < times.length - 1; j++) if (distance(j) < distance(i)) i = j
    drag = {
      i,
      time: times[i],
      from: warp(times[i], -tighten.value),
      x: e.clientX,
      y: e.clientY,
      motion: relativeMotion()
    }
    dots[i].element.classList.add('chosen')
    captureDrag(plot, e)
  }
  plot.onpointermove = (e) => {
    if (!drag || !plot.hasPointerCapture(e.pointerId)) return
    const { motion, time, from, x, y } = drag
    const dy = e.clientY - y
    const { dx } = motion(e.clientX - x, dy, e.shiftKey, e.pointerType === 'touch' ? dy : 0)
    const next = time + dx / (plot.clientWidth * width)
    const amount = pullTime(from, next)
    tighten.set(Math.abs(amount) < 1 ? 0 : amount)
  }
  plot.onlostpointercapture = () => {
    if (drag) dots[drag.i].element.classList.remove('chosen')
    drag = null
  }
  return { plot, draw }
}

export function editTiming(timing, make = timing.edit) {
  const session = editor.session
  const tighten = new Parameter(tightening)
  const swing = new Parameter(defs.transport.swing)
  const { plot, draw } = roll(timing, tighten)
  let even = false,
    changes
  const plan = () => make(changes)
  const hear = audition(
    () => plan().hear(),
    (error) => say(error.message)
  )
  const straight = short('Space hits evenly', 'Even', () => {
    even = !even
    update()
  })
  const reset = textButton(
    'Reset',
    () => {
      even = false
      tighten.set(0, true)
      swing.set(0, true)
      update()
    },
    'flat'
  )
  const apply = textButton('Apply', () => {
    close()
    if (session === editor.session && changes.size) acceptChoice(plan)
  })
  function close() {
    hear.stop()
    plot.closest('dialog').close()
  }
  function update(_, external) {
    if (external) return
    changes = timing.move({ tighten: tighten.value, swing: swing.value, even })
    draw(changes)
    pressed(straight, even)
    apply.disabled = !changes.size
    reset.disabled = !even && !tighten.value && !swing.value
    hear.refresh({ sustain: true })
  }
  tighten.onValue(update)
  swing.onValue(update)
  update()
  const field = (p) => row('pair', p.name, number(p))
  return div(
    'roll-editor',
    plot,
    row('', field(tighten), gap(), field(swing), gap(), straight),
    row('', hear.button, reset, gap(), textButton('Cancel', close, 'flat'), apply)
  )
}
