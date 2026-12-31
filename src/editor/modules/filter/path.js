import { defs, eqBands, fields, splitInputs } from '../../../knf/patch/catalog.js'
import { math } from '../../../host/wasm/module.js'
import { canvas } from '../../fabric/plot.js'
import { $, cmd, div, gap, head, panel, row, short, span } from '../../fabric/elements.js'
import { menu } from '../../fabric/controls.js'
import { freq, Parameter } from '../../fabric/parameter.js'
import { symbol } from '../../fabric/symbols.js'
import { filterPath, impulseSampler, responseOf } from '../../model/filter_path.js'
import { chain } from '../../model/chain.js'
import { editor, param, part, signal, soundingPitch, val } from '../../workspace/context.js'
import { axisMotion, drag } from '../../workspace/controls.js'
import { insertButton, splitSeries } from '../../workspace/insert_actions.js'
import { live, activePlot } from '../../workspace/live.js'
import { tap } from '../../workspace/listening.js'
import { highlight, open, openGroup } from '../../workspace/navigation.js'
import { browseChain } from '../../workspace/scroll.js'
import {
  frequencyGrid,
  responseShape,
  responsePlot,
  responseTick,
  filterDrag,
  probe,
  ringing
} from './curve.js'
import { plotHandles } from '../handles.js'
import { selectedBand } from '../eq.js'
import { phaserPoints } from '../phaser.js'
import { combPoints } from './comb.js'
import { meshPoints } from './mesh.js'
import { spectrumButton } from './spectrum.js'
import { recordingFor } from '../recording.js'

function topology({ stages, splits }) {
  if (!splits.length) return 'Series'
  return stages.length === 1 ? 'Parallel' : 'Combined'
}

export function responseButton(m) {
  if (editor.view.together?.response) return
  const path = filterPath(editor.session.p, m, val)
  if (!path) return
  const title = topology(path)
  const button = short(
    'Edit combined filter response · ' + title,
    'Response',
    () => openGroup('Filter response', path.fields, { response: true }),
    'key response-link'
  )
  button.prepend(symbol('eq'))
  return button
}

function bandMenu(m, name) {
  const label = span()
  const button = menu(
    'Choose band · ' + m.name,
    () => [
      ...eqBands.map((b, i) =>
        cmd('Band ' + (i + 1) + ' · ' + freq(param(m, b.freq).value), () => {
          highlight(m.id)
          $('#editors [data-module="' + m.id + '"]')?.showField(b.freq)
        })
      ),
      cmd('Open ' + m.name, () => open(m.id))
    ],
    label,
    'node-button'
  )
  button.append(symbol('down'))
  return live(button, () => {
    label.textContent = name + ' · ' + freq(param(m, selectedBand(m).freq).value)
  })
}

function makeControl(m, plot, index) {
  if (m.kind === 'convolve') {
    const button = short('Select ' + m.name, m.name, () => highlight(m.id), 'node-button')
    button.dataset.jump = m.id
    const sample = impulseSampler((model, hz, rate) => math.filterStage(model, hz, 60, rate).curve)
    return { m, button, sample, tune: param(m, 'pitch'), trim: param(m, 'trim') }
  }
  const handle = plot.handle(m.name, 'node filter-point')
  handle.element.textContent = index + 1
  const name = index + 1 + ' ' + m.name
  const button =
    m.kind === 'eq'
      ? bandMenu(m, name)
      : short('Select ' + m.name, name, () => open(m.id), 'node-button')
  button.dataset.jump = m.id
  // One number per processor. An EQ exposes the point selected on its card.
  const control = { m, handle, button }
  function bind() {
    if (m.kind === 'comb' || m.kind === 'mesh') {
      control.cut = param(m, 'tune')
      control.q = param(m, m.kind === 'mesh' ? 'decay' : 'feedback')
      return
    }
    const band = m.kind === 'eq' && selectedBand(m)
    control.cut = param(m, band ? band.freq : 'cut')
    control.q = param(m, band ? band.gain : 'q')
    control.band = band
  }
  control.bind = bind
  bind()
  return control
}

function graph(path) {
  const plot = canvas('Drag a filter number or the selected impulse', 'filter-result')
  plot.trace('gate-line')('M0 40H360')
  const label = ringing(plot)
  const reference = plot.trace('base-line')
  const drawResult = responsePlot(plot)
  const tick = plot.trace('filter-tick')
  const inspect = probe(plot, path.stages)
  let index = 0
  const controls = path.filters.map((m) => {
    const c = makeControl(m, plot, index)
    if (c.handle) index++
    return c
  })
  const numbered = controls.filter((c) => c.handle)
  const impulses = new Map(controls.filter((c) => c.sample).map((c) => [c.m, c.sample]))
  const axis = new Parameter(defs.filter.cut)
  for (const c of numbered) c.axis = axis
  const handles = plotHandles(plot, numbered)
  const owner = part(path.filters[0].id)
  let current = controls[0],
    over,
    frame

  function target(p) {
    if (!numbered.length) return current
    const best = handles.closest(current.handle ? current : numbered[0], p)
    // When the impulse is selected its whole curve moves. A numbered
    // handle is still directly accessible without changing selection first.
    if (current.handle) return best
    const { x, y } = best.grip
    return Math.hypot((x - p.x) * p.w, (y - p.y) * p.h) < 14 ? best : current
  }

  function preview(c) {
    if (over === c || plot.hasAttribute('data-active')) return
    over = c
    for (const item of controls) {
      item.handle?.element.classList.toggle('preview', item === over)
      item.button.classList.toggle('preview', item === over)
    }
    draw(frame)
  }
  for (const c of controls) {
    for (const target of [c.button, c.handle?.element].filter(Boolean)) {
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
    const points = []
    for (const m of path.splits) {
      const type = read(m, 'type')
      const split = splitInputs[type]
      if (!split?.controls) continue
      const model = { kind: m.kind, type }
      for (const key of split.controls) model[key] = read(m, key)
      models.set(m, model)
      if (split.id === 'stripes') points.push(...phaserPoints(model, rate))
      else points.push({ cutoff: model.cut })
    }
    for (const { m, band, sample } of controls) {
      const model = { kind: m.kind }
      for (const key of fields[m.kind]) model[key] = read(m, key)
      models.set(m, model)
      if (sample) {
        model.recording = recordingFor(m)
      } else if (band) {
        for (const b of eqBands) {
          const point = { cutoff: Math.min(rate * 0.48, model[b.freq]) }
          points.push(point)
          if (b === band) tunings.set(m, point)
        }
      } else if (m.kind === 'phaser') {
        const [centre, ...turns] = phaserPoints(model, rate)
        tunings.set(m, centre)
        points.push(centre, ...turns)
      } else {
        const tuning = math.filterPitches(model, pitch, rate)
        tunings.set(m, tuning)
        if (m.kind === 'comb') points.push(...combPoints(tuning, model, rate))
        else if (m.kind === 'mesh') points.push(...meshPoints(tuning, model, rate, pitch))
        else points.push(tuning)
      }
    }
    const grid = frequencyGrid(axis, points, rate, 244)
    const tuning = tunings.get(focus.m)
    const x = tuning && axis.fraction(tuning.cutoff)
    const moving = tuning && info && Math.abs(x - axis.fraction(focus.cut.value)) > 0.035
    const active = new Set()
    let selected, mark
    const combined = responseOf(
      path.stages,
      grid.x.length,
      read,
      (m) => {
        if (m.kind === 'parallel') return math.filterStage(models.get(m), grid.hz, pitch, rate)
        active.add(m)
        const stage = impulses.has(m)
          ? impulses.get(m)(models.get(m), grid.hz, rate)
          : math.filterStage(models.get(m), grid.hz, pitch, rate, info?.cutoff?.[m.id])
        if (m === focus.m) {
          selected = responseShape(plot, grid, stage.curve).line
          if (moving) mark = responseTick(grid, stage.curve, x)
        }
        return stage
      },
      () => math.filterReference(grid.hz, rate)
    )

    drawResult(grid, combined)
    reference(selected || '')
    tick(mark || '')
    inspect(grid, combined)

    for (const c of controls) {
      c.handle?.element.classList.toggle('off', !active.has(c.m))
      c.button.classList.toggle('bypassed', !active.has(c.m))
    }
    let name = focus.m.name
    if (focus.sample) {
      label(axis)
      const model = models.get(focus.m)
      plot.text(
        name +
          ' · ' +
          focus.tune.format(model.pitch) +
          ' ↔ · ' +
          focus.trim.format(model.trim) +
          ' ↕'
      )
      return
    }
    if (focus.band) name += ' · Band ' + (eqBands.indexOf(focus.band) + 1)
    const base = mark ? freq(focus.cut.value) + ' → ' : ''
    plot.text(name + ' · ' + base + label(axis, tuning) + ' · ' + focus.q.format())
  }

  live(plot, () => {
    for (const c of controls) if (c.band) c.bind()
    current = controls.find((c) => c.m.id === editor.view.focus) || current
    handles.position()
    for (const c of controls) {
      c.handle?.element.classList.toggle('selected', c === current)
      c.button.classList.toggle('selected', c === current)
    }
    draw(frame)
  })
  activePlot(plot, current.m, draw)

  drag(
    plot,
    'Shape filter response',
    (point) => {
      current = target(point)
      highlight(current.m.id)
      preview(current)
      return current.sample ? axisMotion(current.m, point, 'pitch', 'trim') : filterDrag(current)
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
    const field = target(point)
    return field.cut || field.tune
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
          source: before.source,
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
    spectrumButton(path.stages),
    tap(result)
  )
  const { plot, strip } = graph(path)
  const n = panel('module combined-response', title, div('response-plot', plot), strip)
  if (!path.splits.length) {
    n.classList.add('series')
    const { filters } = path
    const owner = part(filters[0].id)
    if (
      !chain.modSource(owner, filters[0]) &&
      chain.freeSlots(editor.session.p, owner) >= filters.length + 1
    ) {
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
