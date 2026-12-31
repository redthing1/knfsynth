import { roomSurfaces } from '../../knf/patch/catalog.js'
import { plotAxis } from '../fabric/adjustment.js'
import { div, row, span, mark } from '../fabric/elements.js'
import { resetGesture } from '../fabric/input.js'
import { ms } from '../fabric/parameter.js'
import { clamp } from '../model/patch.js'
import { hasEarly } from '../model/assignment.js'
import { editor, param } from '../workspace/context.js'
import { drag, number, plotField, segments } from '../workspace/controls.js'
import { listenAcross } from '../workspace/listen_path.js'
import { tap } from '../workspace/listening.js'
import { live } from '../workspace/live.js'
import { read } from '../workspace/readout.js'
import { trackRoom } from './room.js'
import { returns } from './room_place.js'

const sides = roomSurfaces.map((face) => face.tap)
const index = (x) => clamp(Math.floor(x * sides.length), 0, sides.length - 1)

export function walls(m) {
  const chart = mark(div('wall-chart'), 'Drag a reflection ↕ · M to listen')
  const keys = ['level', 'highs']
  const columns = roomSurfaces.map((face) => {
    const name = tap(m, face.tap)
    name.append(span('', face.name))
    const fields = keys.map((k) => number(m, face[k], { format: (v) => Math.round(v) + '%' }))
    const bar = div('wall-bar')
    const fader = div('wall-fader', div('wall-rail', bar))
    const info = row('wall-name', name, fields)
    chart.append(fader)
    return { face, name, fields, bar, fader, info }
  })
  let axis
  function show(i) {
    axis = keys[i]
    chart.dataset.axis = axis
    for (const col of columns) col.fields.forEach((field, j) => (field.hidden = i !== j))
  }
  const tool = segments('Wall reflections', ['Level', 'Highs'], 'Level', (_, i) => show(i))
  const labels = div(
    'wall-labels',
    columns.map(({ info }) => info)
  )
  const panel = div('room-walls', chart, labels)
  const body = row('module-content', div('display', panel, returns(m, { tool })))
  body.showField = (key) => {
    const i = keys.findIndex((k) => roomSurfaces.some((f) => f[k] === key))
    if (i < 0) return
    tool.parameter.set(i)
  }
  show(0)

  const listen = listenAcross(chart, m, sides, {
    at: index,
    current: () => Math.max(0, sides.indexOf(editor.session.band))
  })
  live(panel, () => {
    const s = editor.session
    const placed = hasEarly(s, m)
    listen(placed)
    panel.classList.toggle('idle', !placed)
    for (const { face, name, fader } of columns) {
      const heard = s.monitor === m.id && s.band === face.tap
      name.disabled = !placed && !heard
      fader.classList.toggle('listening', heard)
    }
  })
  trackRoom(chart, m, (stage, _, model) => {
    columns.forEach(({ face, bar, fader }, i) => {
      for (const key of keys)
        bar.style.setProperty(
          '--' + key,
          param(m, face[key]).fraction(model[face[key]]) * 100 + '%'
        )
      const time = stage.early[i].ms ? ms(stage.early[i].ms) : ''
      if (fader.dataset.time !== time) fader.dataset.time = time
    })
  })

  const at = (p) => roomSurfaces[index(p.x)][axis]
  plotField(chart, m, at)
  resetGesture(chart, (e) => chart.fieldAt({ x: e.clientX, y: e.clientY }))
  drag(
    chart,
    'Wall reflections',
    (p) => {
      const field = param(m, at(p))
      const move = plotAxis(field, p.h, Math.max(100, p.h))
      return { field, move }
    },
    (p, { field, move }) => {
      move(-p.dy, p.travel('y').fine)
      read(field.name, field.format())
    }
  )
  return body
}
