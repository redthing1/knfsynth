import { onContext } from '../../fabric/menu.js'
import { short, span } from '../../fabric/elements.js'
import { ms } from '../../fabric/parameter.js'
import { canvas } from '../../fabric/plot.js'
import { contact } from '../../model/contact.js'
import { drag } from '../../workspace/controls.js'
import { read } from '../../workspace/readout.js'
import { contactSelection, editor, val } from '../../workspace/context.js'
import { activePlot, live, plotChanges, refresh } from '../../workspace/live.js'
import { openDrawing } from '../../workspace/navigation.js'
import { grainSequence, grainTraces, windowControls } from './windows.js'
import { contactMenu } from './menu.js'
import {
  index,
  listenContacts,
  name,
  nearestHit,
  performedContacts,
  points,
  select,
  travel
} from './state.js'
import { rakeStrip } from './rake.js'

const inset = 0.015
const width = 1 - 2 * inset

// the waveform shows which samples are read. this strip shows when each
// window opens, including overlaps between closely spaced contacts.
export function contactRhythm(source, take) {
  if (val(source, 'clock')) return rakeStrip(source, take)
  const plot = canvas('Drag time and strength · Click to edit · M to hear one grain')
  const traces = grainTraces(plot, take)
  const current = plot.trace('heard-grain')
  const label = span('pair-name')
  const button = short('Edit ' + source.name, plot, visit, 'flat contact-events')
  button.append(label)
  let shapes,
    grains = []
  let length, fixed, skipClick

  const nearest = (x) => nearestHit(grains, x)
  function visit(e) {
    if (e.detail && skipClick) return
    if (e.detail) {
      const box = plot.getBoundingClientRect()
      select(source, nearest((e.clientX - box.left) / box.width))
    }
    contactSelection(source).through = take.id
    openDrawing(source)
  }
  listenContacts(plot, source, take, nearest)
  const duration = () => length / (width * shapes[0].time)

  onContext(plot, (_, pos) => {
    skipClick = true
    const box = plot.getBoundingClientRect()
    const x = pos ? (pos.x - box.left) / box.width : undefined
    const i = pos ? nearest(x) : index(source)
    return contactMenu(
      source,
      take,
      i,
      plot,
      pos,
      pos ? Math.max(0, x - inset) * duration() : undefined
    )
  })
  drag(
    plot,
    'Place contact',
    (q) => {
      skipClick = false
      const i = nearest(q.x)
      select(source, i)
      fixed = length
      return { i, point: { ...points(source)[i] }, span: duration(), owner: source }
    },
    (q, held) => {
      const offset = travel(q, held)
      if (!offset) return
      const { point, span, i } = held
      const edit = contact.move(point, 'place', offset.dx * span, (offset.dy * q.h) / 96)
      editor.session.reshape(source, (rows) => Object.assign(rows[i], edit))
      read(name(source, i), ms(edit.at) + ' · ' + edit.level + '%')
    },
    (cancel, held) => {
      skipClick = cancel || held.moved
      fixed = undefined
      refresh()
    }
  )

  const strikes = performedContacts(source, (rows) => {
    shapes = rows
  })
  const redraw = plotChanges(take, windowControls, (player, rate) => {
    const sequence = grainSequence(shapes, player, rate)
    length = fixed ?? sequence.length
    grains = traces.draw(sequence, (time) => inset + (width * time) / length)
    label.textContent = !val(source, 'on') ? 'Off' : grains.length === 1 ? '' : ms(length)
  })
  function update(info) {
    strikes(info)
    redraw(info, shapes)
    const grain = grains[index(source)]
    current(grain?.active ? grain.outline + grain.mark : '')
    traces.light(info)
  }
  activePlot(button, take, update)
  return live(button, () => update())
}
