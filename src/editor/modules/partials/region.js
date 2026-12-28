import { math } from '../../../host/wasm/module.js'
import { defs } from '../../../knf/patch/catalog.js'
import { row, span, pressed, short } from '../../fabric/elements.js'
import { freq } from '../../fabric/parameter.js'
import { canvas, curve } from '../../fabric/plot.js'
import { editor, val } from '../../workspace/context.js'
import { drag, field, pair } from '../../workspace/controls.js'
import { activePlot, live } from '../../workspace/live.js'
import { data, measure, state } from './state.js'

export function regionToggle(m) {
  const button = short('Limit group to a moving band', 'Band', () => {
    const s = editor.session
    const on = !val(m, 'window')
    s.begin('Partial band')
    if (on) {
      const v = state(m)
      if (v.mode === 'Curves') v.mode = 'Group'
      const { group } = data(m)
      // the factory centre can miss an existing selection completely.
      if (val(m, 'centre') === defs.bank.centre.initial && group.some(Boolean)) {
        const first = group.indexOf(1) + 1,
          last = group.lastIndexOf(1) + 1
        if (
          first >= val(m, 'centre') + val(m, 'radius') ||
          last <= val(m, 'centre') - val(m, 'radius')
        ) {
          s.update(m, 'centre', (first + last) / 2)
        }
      }
    }
    s.update(m, 'window', +on)
    s.finish()
  })
  return field(
    m,
    'window',
    live(button, () => pressed(button, !!val(m, 'window'))),
    editor.session.applies(m)
  )
}

export function regionControls(m) {
  const centre = span('region-frequency')
  function report({ fundamental, centre: h }) {
    const text = freq(fundamental * h)
    if (centre.textContent !== text) centre.textContent = text
  }
  live(centre, () => report(measure(m)))
  activePlot(centre, m, (info) => report(measure(m, info)))
  return row(
    'region-controls',
    pair(m, 'centre'),
    pair(m, 'radius'),
    pair(m, 'tracking'),
    pair(m, 'root', 'Root', true),
    centre
  )
}

// the solid line follows the held note. use the handles at the rest
// position so a moving modulation target can still be grabbed.
export function regionPlot(m, show) {
  const n = data(m).group.length
  const plot = canvas(
    'Drag to move the band. Pull an edge for width. Up and down adjusts gain or ring length.',
    'partial-region'
  )
  const base = plot.trace('base-line')
  const shade = plot.trace('shade')
  const line = plot.trace()
  const left = plot.handle('Left edge', 'node edge')
  const right = plot.handle('Right edge', 'node edge')
  const peak = plot.handle('Centre')
  let rest

  function paint(info) {
    const band = info ? measure(m, info) : rest
    const moving = band.centre !== rest.centre || band.radius !== rest.radius
    base(moving ? rest.path : '')
    const shape = moving ? bell(band) : rest.path
    line(shape)
    shade(shape + ' Z')
    show(band)
  }

  function bell({ centre, radius }) {
    return curve(
      96,
      (_, t) => 0.85 - 0.68 * math.partialTaper(2 * t - 1),
      (centre - radius - 0.5) / n,
      (centre + radius - 0.5) / n
    )
  }

  live(plot, () => {
    rest = measure(m)
    rest.path = bell(rest)
    const x = (rest.centre - 0.5) / n,
      w = rest.radius / n
    left(x - w, 0.85)
    right(x + w, 0.85)
    peak(x, 0.17)
    paint()
  })
  activePlot(plot, m, paint)

  drag(
    plot,
    'Shape partial band',
    (q) => {
      const pos = q.x * n + 0.5
      const distance = pos - rest.centre
      const edge = (Math.abs(Math.abs(distance) - rest.radius) * q.w) / n
      const side = edge < 10 && q.y > 0.44 ? Math.sign(distance) : 0
      const caught = (Math.abs(distance) * q.w) / n < 10
      const y = state(m).mode === 'Ring' ? 'life' : 'gain'
      return {
        side,
        unit: n / rest.scale,
        centre: caught ? val(m, 'centre') : pos / rest.scale,
        radius: val(m, 'radius'),
        y,
        vertical: val(m, y)
      }
    },
    (q, a) => {
      const s = editor.session
      if (a.side) {
        s.update(m, 'radius', a.radius + q.dx * a.unit * a.side)
        return
      }
      s.update(m, 'centre', a.centre + q.dx * a.unit)
      const travel = Math.sign(q.dy) * Math.max(0, Math.abs(q.dy * q.h) - 3)
      if (travel || a.touched) {
        a.touched = true
        s.update(
          m,
          a.y,
          a.y === 'life' ? a.vertical * 2 ** (-travel / 45) : a.vertical - travel * 0.21
        )
      }
    }
  )
  return plot
}
