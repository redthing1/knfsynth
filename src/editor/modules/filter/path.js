import { fields } from '../../../knf/patch/catalog.js'
import { math } from '../../../host/wasm/module.js'
import { canvas, fill } from '../../fabric/plot.js'
import { $, div, gap, head, panel, row, short, span } from '../../fabric/elements.js'
import { symbol } from '../../fabric/symbols.js'
import { filterPath, responseOf } from '../../model/filter_path.js'
import { chain } from '../../model/chain.js'
import { editor, param, part, signal, soundingPitch, val } from '../../workspace/context.js'
import { drag } from '../../workspace/controls.js'
import { insertButton, splitSeries } from '../../workspace/insert_actions.js'
import { live, activePlot } from '../../workspace/live.js'
import { tap } from '../../workspace/listening.js'
import { highlight, open, openGroup } from '../../workspace/navigation.js'
import { browseChain } from '../../workspace/scroll.js'
import { frequencyGrid, responseLine, filterDrag, probe, ringing } from './curve.js'

function topology({ stages, splits }) {
  if (!splits.length) return 'Series'
  return stages.length === 1 ? 'Parallel' : 'Combined'
}

export function responseButton(m) {
  if (editor.view.together?.response) return
  const path = filterPath(editor.session.p, m)
  if (!path) return
  const title = topology(path)
  const button = short(
    'Edit combined filter response · ' + title,
    'Response',
    () => {
      const fields = path.filters.map((f) => f.id + '.cut')
      openGroup('Filter response', fields, true)
    },
    'key response-link'
  )
  button.prepend(symbol('eq'))
  return button
}

function makeControl(m, plot, index) {
  const handle = plot.handle(m.name, 'node filter-point')
  handle.element.textContent = index + 1
  const cut = param(m, 'cut'),
    q = param(m, 'q')
  return { m, cut, q, handle, x: () => cut.fraction(), y: () => 0.91 - 0.82 * q.fraction() }
}

function closest(controls, current, { x, y, w, h }) {
  const distance = (c) => Math.hypot((x - c.x()) * w, (y - c.y()) * h)
  let selected = current
  for (const c of controls) {
    if (distance(c) < distance(selected)) selected = c
  }
  return selected
}

function graph(path) {
  const plot = canvas(
    'Combined small-signal response · dashed line shows selected filter · drag a number for cutoff and resonance',
    'filter-result'
  )
  plot.trace('gate-line')('M0 40H360')
  const label = ringing(plot)
  const area = plot.trace('shade')
  const reference = plot.trace('base-line')
  const line = plot.trace()
  const inspect = probe(plot)
  const controls = path.filters.map((m, i) => makeControl(m, plot, i))
  const owner = part(path.filters[0].id)
  let current = controls[0]

  function draw(info) {
    const pitch = soundingPitch(owner, info)
    const rate = editor.audio?.sampleRate || 48000
    const read = (m, k) => signal(m, k, info?.controls)
    const models = new Map()
    const tunings = new Map()
    for (const { m } of controls) {
      const model = { kind: m.kind }
      for (const key of fields[m.kind]) model[key] = read(m, key)
      models.set(m, model)
      tunings.set(m, math.filterPitches(model, pitch, rate))
    }
    const grid = frequencyGrid(current.cut, tunings.values(), rate, 244)
    const reading = label(current.cut, tunings.get(current.m))
    plot.text(current.m.name + ' · ' + reading + ' · ' + current.q.format())
    let selected
    const combined = responseOf(path.stages, grid.x.length, read, (m) => {
      const values = math.filterCurve(models.get(m), grid.hz, pitch, rate)
      if (m === current.m) selected = responseLine(grid, values)
      return values
    })
    const trace = responseLine(grid, combined)
    area(fill(trace))
    line(trace)
    reference(selected || '')
    inspect(grid, combined)
  }
  live(plot, () => {
    current = controls.find((c) => c.m.id === editor.view.focus) || current
    for (const c of controls) {
      c.handle(c.x(), c.y())
      c.handle.element.classList.toggle('selected', c === current)
      c.handle.element.classList.toggle('off', !val(c.m, 'on'))
    }
    draw(null)
  })
  activePlot(plot, current.m, draw)

  drag(
    plot,
    'Shape filter response',
    (point) => {
      current = closest(controls, current, point)
      highlight(current.m.id)
      return filterDrag(current)
    },
    (point, move) => move(point)
  )

  plot.fieldAt = ({ x, y }) => {
    const box = plot.getBoundingClientRect()
    const point = {
      x: (x - box.left) / box.width,
      y: (y - box.top) / box.height,
      w: box.width,
      h: box.height
    }
    const { m } = closest(controls, current, point)
    return $('[data-control="' + m.id + '.cut"]', plot.closest('.board'))
  }
  return plot
}

function labels(path) {
  const strip = row('desk-items')
  for (const [index, m] of path.filters.entries()) {
    const label = index + 1 + ' ' + m.name
    const focus = short('Select ' + m.name, label, () => open(m.id), 'node-button')
    focus.dataset.jump = m.id
    if (index && !path.splits.length) strip.append(span('connector', '›'))
    strip.append(focus)
    if (!path.splits.length) {
      const before = chain.locate(editor.session.p, m)
      const lane = before.through.at(-1)?.lane
      strip.append(
        insertButton(lane || before.part, {
          index: before.index + 1,
          name: 'Insert after ' + m.name
        })
      )
    }
  }
  return browseChain(strip)
}

export function responsePanel(path) {
  const result = path.stages.at(-1)
  const title = head(
    'module-title',
    span('response-name', topology(path)),
    gap(),
    span('response-label', 'Small signal'),
    tap(result)
  )
  const n = panel(
    'module combined-response',
    title,
    div('response-plot', graph(path)),
    labels(path)
  )
  if (!path.splits.length) {
    n.classList.add('series')
    const { filters } = path
    const owner = part(filters[0].id)
    if (chain.freeSlots(editor.session.p, owner) >= filters.length + 1) {
      const both = owner && editor.session.local ? ' · both strokes' : ''
      const name = 'Run ' + filters.length + ' filters in parallel at equal levels' + both
      const action = short(name, 'Run in parallel' + both, () =>
        splitSeries(filters[0], filters.length)
      )
      title.insertBefore(action, title.children[1])
    }
  }
  return n
}
