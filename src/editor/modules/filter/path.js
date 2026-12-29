import { fields } from '../../../knf/patch/catalog.js'
import { math } from '../../../host/wasm/module.js'
import { canvas, fill } from '../../fabric/plot.js'
import { div, gap, head, panel, row, short, span } from '../../fabric/elements.js'
import { freq } from '../../fabric/parameter.js'
import { symbol } from '../../fabric/symbols.js'
import { filterPath, responseOf } from '../../model/filter_path.js'
import { chain } from '../../model/chain.js'
import { editor, param, part, signal, soundingPitch } from '../../workspace/context.js'
import { drag } from '../../workspace/controls.js'
import { insertButton, splitSeries } from '../../workspace/insert_actions.js'
import { live, activePlot } from '../../workspace/live.js'
import { tap } from '../../workspace/listening.js'
import { highlight, open, openGroup } from '../../workspace/navigation.js'
import { browseChain } from '../../workspace/scroll.js'
import { frequencyGrid, responseLine, responseTick, filterDrag, probe, ringing } from './curve.js'
import { filterHandles } from './handles.js'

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
  const name = index + 1 + ' ' + m.name
  const button = short('Select ' + m.name, name, () => open(m.id), 'node-button')
  button.dataset.jump = m.id
  const cut = param(m, 'cut'),
    q = param(m, 'q')
  return { m, cut, q, handle, button }
}

function graph(path) {
  const plot = canvas('Drag a number to adjust that filter', 'filter-result')
  plot.trace('gate-line')('M0 40H360')
  const label = ringing(plot)
  const area = plot.trace('shade')
  const reference = plot.trace('base-line')
  const line = plot.trace()
  const tick = plot.trace('filter-tick')
  const inspect = probe(plot)
  const controls = path.filters.map((m, i) => makeControl(m, plot, i))
  const handles = filterHandles(plot, controls)
  const owner = part(path.filters[0].id)
  let current = controls[0],
    over,
    frame

  function preview(c) {
    if (over === c || plot.hasAttribute('data-active')) return
    over = c
    for (const item of controls) {
      item.handle.element.classList.toggle('preview', item === over)
      item.button.classList.toggle('preview', item === over)
    }
    draw(frame)
  }
  for (const c of controls) {
    for (const target of [c.button, c.handle.element]) {
      target.addEventListener('pointerenter', (e) => {
        if (!e.buttons) preview(c)
      })
      target.addEventListener('pointerleave', () => preview())
    }
    c.button.addEventListener('focus', () => preview(c))
    c.button.addEventListener('blur', () => preview())
  }

  function draw(info) {
    frame = info
    const focus = over || current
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
    const grid = frequencyGrid(focus.cut, tunings.values(), rate, 244)
    const tuning = tunings.get(focus.m)
    const x = focus.cut.fraction(tuning.cutoff)
    const moving = info && Math.abs(x - focus.cut.fraction()) > 0.035
    const active = new Set()
    let selected, mark
    const combined = responseOf(
      path.stages,
      grid.x.length,
      read,
      (m) => {
        active.add(m)
        const stage = math.filterStage(models.get(m), grid.hz, pitch, rate, info?.cutoff?.[m.id])
        if (m === focus.m) {
          selected = responseLine(grid, stage.curve)
          if (moving) mark = responseTick(grid, stage.curve, x)
        }
        return stage
      },
      () => math.filterReference(grid.hz, rate)
    )

    const trace = responseLine(grid, combined)
    area(fill(trace))
    line(trace)
    reference(selected || '')
    tick(mark || '')
    inspect(grid, combined)

    for (const c of controls) {
      c.handle.element.classList.toggle('off', !active.has(c.m))
      c.button.classList.toggle('bypassed', !active.has(c.m))
    }
    const name = over ? over.button.textContent : focus.m.name
    const base = mark ? freq(focus.cut.value) + ' → ' : ''
    plot.text(name + ' · ' + base + label(focus.cut, tuning) + ' · ' + focus.q.format())
  }

  live(plot, () => {
    current = controls.find((c) => c.m.id === editor.view.focus) || current
    handles.position()
    for (const c of controls) c.handle.element.classList.toggle('selected', c === current)
    draw(frame)
  })
  activePlot(plot, current.m, draw)

  drag(
    plot,
    'Shape filter response',
    (point) => {
      current = handles.closest(current, point)
      highlight(current.m.id)
      preview(current)
      return filterDrag(current)
    },
    (point, move) => move(point),
    (cancel) => {
      if (cancel) return
      handles.position()
      preview()
    }
  )

  plot.fieldAt = ({ x, y }) => {
    const box = plot.getBoundingClientRect()
    const point = {
      x: (x - box.left) / box.width,
      y: (y - box.top) / box.height,
      w: box.width,
      h: box.height
    }
    return handles.closest(current, point).cut
  }
  return { plot, strip: labels(path, controls) }
}

function labels(path, controls) {
  const strip = row('desk-items')
  for (const [index, { m, button }] of controls.entries()) {
    if (index && !path.splits.length) strip.append(span('connector', '›'))
    strip.append(button)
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
  const { plot, strip } = graph(path)
  const n = panel('module combined-response', title, div('response-plot', plot), strip)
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
