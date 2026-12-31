import { defs, eqBands, fields, splitInputs } from '../../../knf/patch/catalog.js'
import { math } from '../../../host/wasm/module.js'
import { canvas } from '../../fabric/plot.js'
import { $, cmd, short, span } from '../../fabric/elements.js'
import { menu } from '../../fabric/controls.js'
import { freq, Parameter } from '../../fabric/parameter.js'
import { symbol } from '../../fabric/symbols.js'
import { impulseSampler, responseOf } from '../../model/filter_path.js'
import { chain } from '../../model/chain.js'
import { editor, param, part, signal, soundingPitch } from '../../workspace/context.js'
import { axisMotion, drag } from '../../workspace/controls.js'
import { live, activePlot } from '../../workspace/live.js'
import { highlight, open } from '../../workspace/navigation.js'
import {
  frequencyGrid,
  responseShape,
  responsePlot,
  playedCorner,
  filterDrag,
  probe
} from './curve.js'
import { pitchLabel } from './pitch.js'
import { plotHandles } from '../handles.js'
import { selectedBand } from '../eq.js'
import { harmonicPoints } from '../harmonic_split.js'
import { phaserPoints } from '../phaser.js'
import { combPoints } from './comb.js'
import { meshPoints } from './mesh.js'
import { recordingFor } from '../recording.js'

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

export function responseGraph(path) {
  const plot = canvas('Drag a filter number or the selected impulse', 'filter-result')
  plot.trace('gate-line')('M0 40H360')
  const label = pitchLabel(plot)
  const reference = plot.trace('base-line')
  const drawResult = responsePlot(plot)
  const tick = plot.trace('filter-tick')
  let index = 0
  const controls = path.filters.map((m) => {
    const c = makeControl(m, plot, index)
    const lanes = chain.path(editor.session.p, m).map(({ lane }) => lane.name)
    c.name = [...lanes, m.name].join(' › ')
    if (c.handle) index++
    return c
  })
  const numbered = controls.filter((c) => c.handle)
  const impulses = new Map(controls.filter((c) => c.sample).map((c) => [c.m, c.sample]))
  const inspect = probe(plot, path.stages, {
    pitches: numbered.length ? () => numbered.map((c) => c.cut) : undefined
  })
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
      else if (split.id === 'harmonics')
        points.push(...harmonicPoints(model, math.filterPitches(model, pitch, rate), rate))
      else if (model.cut != null) points.push({ cutoff: model.cut })
    }
    for (const { m, band, sample } of controls) {
      const model = { kind: m.kind, driver: m.driver }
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
        if (m.kind === 'comb') points.push(...combPoints(tuning, model, rate, pitch))
        else if (m.kind === 'mesh') points.push(...meshPoints(tuning, model, rate, pitch))
        else points.push(tuning)
      }
    }
    const grid = frequencyGrid(axis, points, rate, 244)
    const tuning = tunings.get(focus.m)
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
          mark = playedCorner(grid, stage.curve, axis, focus.cut, tuning)
        }
        return stage
      },
      () => math.filterReference(grid.hz, rate)
    )

    drawResult(grid, combined)
    reference(selected || '')
    tick(mark?.path || '')
    inspect(grid, combined)

    for (const c of controls) {
      c.handle?.element.classList.toggle('off', !active.has(c.m))
      c.button.classList.toggle('bypassed', !active.has(c.m))
    }
    let name = focus.name
    if (focus.sample) {
      const model = models.get(focus.m)
      label(
        axis,
        null,
        focus.m,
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
    label(axis, tuning, focus.m, name + ' · ' + base, ' · ' + focus.q.format())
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
  return { plot, controls }
}
