import { response, filterDrag, probe } from './curve.js'
import { pitchLabel } from './pitch.js'
import { comparison } from './comparison.js'
import { filterGrips } from './grips.js'
import { vowelFields } from './vowel.js'
import { filterInput } from './input.js'
import { cellCurrent } from './current.js'
import { circuitMeters, driveStages } from './stages.js'
import { defs, fields, filterEngines, labels } from '../../../knf/patch/catalog.js'
import { group, select } from '../../fabric/controls.js'
import { div, row, span } from '../../fabric/elements.js'
import { Parameter, freq } from '../../fabric/parameter.js'
import { canvas, fill } from '../../fabric/plot.js'
import { incoming } from '../../model/patch.js'
import { pitchOffset } from '../../model/spectrum.js'
import {
  val,
  param,
  signal,
  part,
  tint,
  getSource,
  editor,
  soundingPitch
} from '../../workspace/context.js'
import { choice, pair, drag } from '../../workspace/controls.js'
import { live, activePlot } from '../../workspace/live.js'
import { namedStops } from '../../workspace/stops.js'
import { inspectModels, inspectSettings } from '../../workspace/model_comparison.js'
import { switchType } from '../../workspace/module_items.js'

const outputs = defs.ladder.poles.labels.map((name) => {
  if (name === 'Band') return { name, icon: 'bandpass' }
  if (name === 'Dip') return { name, icon: 'dip' }
  return { name, text: name.split(' ')[0] }
})

function controls(m, big, compare) {
  const stops = (key, options) => namedStops(m, key, options, compare.stop(key))
  const typeOptions = (options) =>
    choice(m, 'type', {
      ...options,
      inspect: inspectSettings(m, 'type', compare.stop('type'))
    })
  const common = big ? [pair(m, 'trim')] : []
  if (m.kind === 'filter') return [typeOptions({ arrows: false }), vowelFields(m), ...common]
  if (m.kind === 'rise') return [pair(m, 'sense'), pair(m, big ? 'trim' : 'key')]
  if (m.kind === 'edge' || m.kind === 'junction') {
    const type =
      m.kind === 'junction'
        ? stops('morph', ['Low', 'Band', 'High'])
        : typeOptions({
            group: true,
            options: [
              { name: 'Low pass', text: 'LP 12' },
              { name: 'High pass', text: 'HP 6' }
            ]
          })
    return [type, pair(m, 'push'), ...(big ? common : [pair(m, 'key')]), circuitMeters(m)]
  }
  if (fields[m.kind].includes('poles')) {
    const poles = stops('poles', outputs)
    poles.classList.add('ladder-output')
    const range = stops('bassFocus', [
      { name: 'Full range', text: 'Full' },
      { name: 'Lows only', text: 'Lows' }
    ])
    const boost = big
      ? [row('pair boost-range', span('pair-name', 'Boost'), range)]
      : [pair(m, 'bass'), range]
    return [poles, ...driveStages(m), ...boost, ...common]
  }
  return [
    stops('morph', ['Low', 'Mid', 'High']),
    stops('band', ['Notch', 'Band']),
    ...driveStages(m),
    ...common
  ]
}

const names = filterEngines.map((kind) => (kind === 'filter' ? 'SVF' : labels[kind]))

function models(m, preview) {
  const current = filterEngines.indexOf(m.kind)
  const engine = new Parameter({
    name: 'Filter engine',
    options: names,
    initial: current,
    change: (p) => switchType(m, filterEngines[p.value])
  })
  const inspect = inspectModels(m, filterEngines, preview)
  return [group(engine, { inspect }), select(engine, { inspect })]
}

export function filterBody(m, big) {
  const g = canvas('Cutoff ↔ · Resonance ↕', 'filter')
  const rise = m.kind === 'rise'
  const dynamic = rise || m.kind === 'junction'
  const travel = (m.driver || dynamic) && g.trace('fm-range')
  if (travel) g.title += ' · Played cutoff shaded'
  const pitch = pitchLabel(g)
  const base = g.trace('base-line')
  const area = g.trace('shade')
  const line = g.trace()
  const tick = g.trace('filter-tick')
  const cut = param(m, 'cut')
  const resonance = param(m, 'q')
  const grips = filterGrips(g, m, cut, resonance)
  const inspect = probe(g, m, { handle: grips, pitches: () => [cut] })
  const compare = comparison(g, m, cut)
  const targets = incoming(editor.session.p, m.id)
  if (targets.length) tint(g, getSource(targets[0].from))
  let saved, corner, scale, formants
  function paint(controls, key = soundingPitch(part(m.id)), played) {
    const rate = editor.audio?.sampleRate || 48000
    const model = { kind: m.kind, driver: m.driver }
    for (const k of fields[m.kind]) {
      model[k] = k === 'on' ? 1 : signal(m, k, controls)
    }
    const { path, tuning, corner: current } = response(model, key, rate, cut, inspect, played)
    compare.update(model, key, rate)
    if (!controls) saved = path
    base(controls ? saved : '')
    line(path)
    area(fill(path))
    if (!controls) formants = grips.draw(model, tuning, key, rate)
    corner = formants ? undefined : current
    scale = formants ? 1 : pitchOffset(cut, key, (k) => model[k]).scale
    tick(corner?.path || '')
    const from = corner ? freq(cut.value) + ' → ' : ''
    pitch(cut, tuning, m, from, formants ? ' · ' + freq(tuning.second) : '')
  }
  drag(
    g,
    'Shape filter',
    (start) => {
      const grip = grips.hit(start)
      if (grip?.move) return grip.move()
      return filterDrag({ m, cut, q: resonance, corner, scale }, grip ? null : start)
    },
    (point, move) => move(point)
  )
  live(g, () => paint(null))
  let previewed = false
  activePlot(g, m, (info) => {
    const range = info?.cutoff?.[m.id]
    if (dynamic || targets.length || val(m, 'key') || info?.preview || previewed)
      paint(info?.controls, soundingPitch(part(m.id), info), range)
    previewed = !!info?.preview
    if (!travel) return
    if (!range || range.low >= range.high) return travel('')
    const rate = editor.audio?.sampleRate || 48000
    const x = (value) => (360 * cut.fraction(value * rate)).toFixed(2)
    travel('M' + x(range.low) + ' 0H' + x(range.high) + 'V100H' + x(range.low) + 'Z')
  })

  const plots = m.kind === 'transistor' ? row('filter-graphs', g, cellCurrent(m)) : g
  const display = div('display', plots)
  const input = filterInput(m)
  if (big || input) {
    const types = big && models(m, compare.model)
    display.append(row('filter-tools', types && div('filter-engines', types), input))
  }
  return row(
    'module-content filter-editor',
    display,
    div('parameters', ...controls(m, big, compare))
  )
}
