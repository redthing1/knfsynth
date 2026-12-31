import { math } from '../../../host/wasm/module.js'
import { onContext } from '../../fabric/menu.js'
import { short, span } from '../../fabric/elements.js'
import { ms } from '../../fabric/parameter.js'
import { canvas, plotPoint } from '../../fabric/plot.js'
import { contact } from '../../model/contact.js'
import { drag } from '../../workspace/controls.js'
import { read } from '../../workspace/readout.js'
import { contactSelection, editor, val } from '../../workspace/context.js'
import { activePlot, live, plotChanges, refresh } from '../../workspace/live.js'
import { openDrawing } from '../../workspace/navigation.js'
import { grainOutline } from '../grain.js'
import { contactMenu } from './menu.js'
import { index, listenContacts, name, performedContacts, points, select, travel } from './state.js'

const inset = 0.015
const width = 1 - 2 * inset

function hits(shapes, size, peak, fixed) {
  const length = fixed || Math.max(...shapes.map((p) => p.at)) + size
  const maximum = Math.max(1, ...shapes.map((p) => Math.abs(p.level)))
  const x = (time) => inset + (width * time) / length
  const grains = shapes.map((p, i) => {
    const height = Math.sqrt(Math.abs(p.level) / maximum)
    let outline = ''
    grainOutline(peak, (t, level, first) => {
      outline += plotPoint(x(p.at + size * t), 0.92 - 0.82 * height * level, first)
    })
    const start = x(p.at)
    const mark = plotPoint(start, 0.92, true) + 'V' + (82 - 73 * height).toFixed(1)
    return { i, start, outline: outline + 'Z', mark }
  })
  return { grains, length }
}

// the waveform shows which samples are read. this strip shows when each
// window opens, including overlaps between closely spaced contacts.
export function contactRhythm(source, take) {
  const plot = canvas(
    'Drag time and strength · Click to edit · M to hear one grain',
    'contact-rhythm'
  )
  const windows = plot.trace('contact-windows')
  const marks = plot.trace('contact-times')
  const skipped = plot.trace('skipped-hits')
  const current = plot.trace('heard-grain')
  const label = span('pair-name')
  const button = short('Edit ' + source.name, plot, visit, 'flat contact-events')
  button.append(label)
  let shapes,
    grains = [],
    last = -1,
    fired = -1
  let length, fixed, skipClick

  function nearest(x) {
    let best = Infinity,
      selected = index(source)
    for (const grain of grains) {
      const distance = Math.abs(x - grain.start)
      if (distance < best) {
        best = distance
        selected = grain.i
      }
    }
    return selected
  }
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
  const redraw = plotChanges(take, ['size', 'skew', 'first', 'every'], (player, rate) => {
    const { size, skew } = player
    const burst = hits(shapes, size, math.grainPeak(size, skew), fixed)
    const played = contact.played(shapes, player, rate / 1000)
    length = burst.length
    grains = burst.grains
    const heard = grains.filter((g) => played.has(g.i))
    windows(heard.map((g) => g.outline).join(''))
    marks(heard.map((g) => g.mark).join(''))
    skipped(
      grains
        .filter((g) => !played.has(g.i))
        .map((g) => g.mark)
        .join('')
    )
    label.textContent = !val(source, 'on') ? 'Off' : grains.length === 1 ? '' : ms(burst.length)
  })
  function update(info) {
    strikes(info)
    redraw(info, shapes)
    const grain = grains[index(source)]
    current(grain ? grain.outline + grain.mark : '')
    const now = info?.seconds ?? -1
    if (now < last || !info) fired = -1
    if (info?.levels?.[take.id]?.output) fired = now + 0.09
    button.classList.toggle('fired', fired > now)
    last = now
  }
  activePlot(button, take, update)
  return live(button, () => update())
}
