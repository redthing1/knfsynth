import { button, div, gap, icon, row, span } from '../fabric/elements.js'
import { popup } from '../fabric/menu.js'
import { Parameter, fmt, ms } from '../fabric/parameter.js'
import { canvas, plotPoint, svg, wavePath } from '../fabric/plot.js'
import { motionContour, motionNames, motionTrace } from '../model/captured_motion.js'
import { contourChoice } from '../model/choices.js'
import { spec } from '../model/patch.js'
import { audition, listening } from './audition.js'
import { editor } from './context.js'
import { segments } from './controls.js'
import { say } from './messages.js'
import { previewControl, previewDepth } from './modulation_picker.js'
import { open } from './navigation.js'

function curveDisplay(take) {
  const plot = canvas('Contour', 'curve-cut')
  plot.trace('recording')(wavePath(take.samples, true))
  const centre = plot.trace('guide')
  const detail = plot.trace('detail')
  const curve = plot.trace()
  const nodes = svg('g')
  plot.svg.append(nodes)
  const y = (p) => 0.92 - 0.84 * p.level
  const path = (points) => points.map((p) => plotPoint(p.at, y(p))).join('')
  function draw(trace, held = []) {
    centre(trace?.depth ? 'M0 50H360' : '')
    detail(trace ? path(trace.points) : '')
    curve(path(held))
    nodes.replaceChildren(
      ...held.map((p) => svg('circle', { cx: 360 * p.at, cy: 100 * y(p), r: 2.5 }))
    )
  }
  return { plot, draw }
}

export function chooseContour(anchor, take, target = {}, used) {
  const s = editor.session
  const { m, key } = target
  const field = key && spec(s.p, m, key)
  const title = key ? m.name + ' · ' + field.name : m ? 'Curve · ' + m.name : 'Contour'
  const first = field?.unit === 'st' ? 'Pitch' : motionNames[0]
  const traces = new Map()
  let active, curve
  const make = () => contourChoice(s, curve, target, active.depth?.value, !!active.trace.depth)
  const hearing = audition(
    () => make().hear(),
    (e) => say(e.message)
  )
  hearing.loop = listening()
  function accept() {
    hearing.stop()
    try {
      const source = make().commit()
      dialog.close()
      used()
      open(source.id)
    } catch (e) {
      say(e.message)
    }
  }

  const close = icon('Cancel', 'close', () => dialog.close())
  const info = span('cut-length')
  const header = row('tone-head', span('', title), gap(), info, close)
  const mode = segments('Trace', motionNames, first, select)
  const { plot, draw } = curveDisplay(take)
  const controls = div('curve-controls')
  const add = button(key ? 'Connect' : m ? 'Replace curve' : 'Add Contour', { action: accept })
  const bottom = row('tone-actions', m && hearing.button, gap(), add)
  const picker = div('tone-picker', header, mode, plot, controls, bottom)

  function update() {
    if (!active?.trace) return
    curve = motionContour(active.trace, active.points?.value)
    draw(active.trace, curve.line.held)
    hearing.refresh({ sustain: true })
  }
  function select(name) {
    if (!traces.has(name)) {
      try {
        const trace = motionTrace(take, name)
        const max = motionContour(trace).line.held.length
        const points =
          max > 2 &&
          new Parameter({
            name: 'Points',
            min: 2,
            max,
            step: 1,
            initial: max,
            change: update
          })
        const depth = key && previewDepth(s, m.id, key, trace.depth)
        if (depth) depth.onValue(() => hearing.refresh({ sustain: true }))
        traces.set(name, { trace, depth, points })
      } catch (e) {
        traces.set(name, { reason: e.message })
      }
    }
    active = traces.get(name)
    const { trace, depth, points, reason } = active
    add.disabled = hearing.button.disabled = !trace
    const time =
      m && !key ? s.param(m, 'time').format() : ms((1000 * take.samples.length) / take.rate)
    info.textContent = trace?.depth && !key ? fmt(trace.depth, 2) + ' st · ' + time : time
    plot.text(reason || '')
    controls.replaceChildren(...[points, depth].filter(Boolean).map(previewControl))
    if (!trace) {
      hearing.stop()
      draw()
      return
    }
    update()
  }
  select(first)
  const dialog = popup(anchor, title, picker)
  dialog.addEventListener('close', hearing.stop)
}
