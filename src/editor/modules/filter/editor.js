import { response, filterDrag, probe, ringing } from './curve.js'
import { dipHandle } from './dip.js'
import { liftHandle } from './lift.js'
import { vowelFields, vowelHandles } from './vowel.js'
import { filterInput } from './input.js'
import { defs, filterEngines, fields, labels, carries } from '../../../knf/patch/catalog.js'
import { group, select } from '../../fabric/controls.js'
import { div, row, span, $ } from '../../fabric/elements.js'
import { Parameter, freq } from '../../fabric/parameter.js'
import { canvas, fill } from '../../fabric/plot.js'
import { replace } from '../../model/compose.js'
import { clamp, incoming, copy, lookup, read } from '../../model/patch.js'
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
import { choice, pair, drag, plotField } from '../../workspace/controls.js'
import { live, motion, activePlot } from '../../workspace/live.js'
import { namedStops } from '../../workspace/stops.js'
import { inspectModels } from '../../workspace/model_comparison.js'
import { switchType } from '../../workspace/module_items.js'

function attenuation(m, label, key, description, range = 24) {
  const meter = span('saturation')
  label.title = description + ' · 0–' + range + ' dB'
  label.classList.add('pre-gain')
  label.append(meter)
  return motion(label, (info) => {
    const loss = info[key]?.[m.id] || 0
    meter.style.width = clamp(loss / range) * 100 + '%'
  })
}

function metered(m, key = 'push') {
  const control = pair(m, key)
  const label = $('.pair-name', control)
  if (key === 'cells')
    attenuation(m, label, 'cells', 'Strongest attenuation inside the four stages', 16)
  else attenuation(m, label, 'loss', 'Peak attenuation at the input')
  return control
}

function circuitMeters(m) {
  const junction = m.kind === 'junction'
  return row(
    'filter-loss',
    attenuation(
      m,
      span('', 'Out'),
      'loss',
      junction ? 'Limiting at the return amplifier' : 'Attenuation at the output tap'
    ),
    junction
      ? attenuation(m, span('', 'Load'), 'cells', 'Shared current between the two arms', 8)
      : attenuation(
          m,
          span('', 'Loop'),
          'cells',
          'Strongest attenuation between stages or in the feedback loop'
        )
  )
}

const outputs = defs.ladder.poles.labels.map((name) => {
  if (name === 'Band') return { name, icon: 'bandpass' }
  if (name === 'Dip') return { name, icon: 'dip' }
  return { name, text: name.split(' ')[0] }
})

function controls(m, big) {
  const single = (key) => choice(m, key, { arrows: false })
  const common = big ? [pair(m, 'trim')] : []
  if (m.kind === 'filter') return [single('type'), vowelFields(m), ...common]
  if (m.kind === 'rise') return [pair(m, 'sense'), pair(m, big ? 'trim' : 'key')]
  if (m.kind === 'edge' || m.kind === 'junction') {
    const type =
      m.kind === 'junction'
        ? namedStops(m, 'morph', ['Low', 'Band', 'High'])
        : choice(m, 'type', {
            group: true,
            options: [
              { name: 'Low pass', text: 'LP 12' },
              { name: 'High pass', text: 'HP 6' }
            ]
          })
    return [type, pair(m, 'push'), ...(big ? common : [pair(m, 'key')]), circuitMeters(m)]
  }
  if (fields[m.kind].includes('poles')) {
    const poles = namedStops(m, 'poles', outputs)
    poles.classList.add('ladder-output')
    const cells = fields[m.kind].includes('cells') ? [metered(m, 'cells')] : []
    const range = namedStops(m, 'bassFocus', [
      { name: 'Full range', text: 'Full' },
      { name: 'Lows only', text: 'Lows' }
    ])
    const boost = big
      ? [row('pair boost-range', span('pair-name', 'Boost'), range)]
      : [pair(m, 'bass'), range]
    return [poles, metered(m), ...cells, ...boost, ...common]
  }
  return [
    namedStops(m, 'morph', ['Low', 'Mid', 'High']),
    namedStops(m, 'band', ['Notch', 'Band']),
    metered(m),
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

function exchanged(m, kind, candidate) {
  const p = candidate || copy(editor.session.p)
  const next = lookup(p, m.id)
  if (!candidate) replace(p, next, kind)
  const other = { kind }
  for (const k of fields[kind]) other[k] = read(p, next, k, editor.session.scopeFor(m))
  return other
}

export function filterBody(m, big) {
  const g = canvas('Cutoff ↔ · Resonance ↕', 'filter')
  const rise = m.kind === 'rise'
  const dynamic = rise || m.kind === 'junction'
  const travel = (m.driver || dynamic) && g.trace('fm-range')
  if (travel) g.title += ' · Played cutoff shaded'
  const pitch = ringing(g)
  const base = g.trace('base-line')
  const area = g.trace('shade')
  const line = g.trace()
  const point = g.handle()
  const cut = param(m, 'cut')
  const lift = rise && liftHandle(g, m, cut)
  const vowel = m.kind === 'filter' && vowelHandles(g, m, cut)
  const dip = 'poles' in m && dipHandle(g, m, cut, point)
  const secondary = lift || vowel || dip
  const inspect = probe(g, secondary)
  const ghost = g.trace('compared-response')
  const resonance = param(m, 'q')
  const targets = incoming(editor.session.p, m.id)
  if (targets.length) tint(g, getSource(targets[0].from))
  let other, saved
  function paint(controls, key = soundingPitch(part(m.id)), played) {
    const rate = editor.audio?.sampleRate || 48000
    const model = { kind: m.kind }
    for (const k of fields[m.kind]) {
      model[k] = k === 'on' ? 1 : signal(m, k, controls)
      if (other && carries(m.kind, other.kind, k)) other[k] = model[k]
    }
    const { path, tuning } = response(model, key, rate, cut, inspect, played)
    if (other) ghost(response(other, key, rate, cut).path)
    if (!controls) saved = path
    base(controls ? saved : '')
    line(path)
    area(fill(path))
    const height = 0.91 - 0.82 * resonance.fraction()
    if (vowel && vowel.draw()) {
      point.element.hidden = true
      g.text(freq(tuning.cutoff) + ' · ' + freq(tuning.second))
    } else {
      if (!dip) point(cut.fraction(), height)
      else if (!controls) dip.draw(model, tuning, key, rate, height)
      g.text(pitch(cut, tuning))
      if (lift) lift.draw(rate, height)
    }
  }
  plotField(g, m, (q) => (secondary && secondary.hit(q)?.key) || 'cut')
  drag(
    g,
    'Shape filter',
    (start) => {
      const peak = secondary && secondary.hit(start)
      if (peak) return secondary.move(peak)
      return filterDrag({ m, cut, q: resonance }, start)
    },
    (point, move) => move(point)
  )
  live(g, () => paint(null))
  activePlot(g, m, (info) => {
    const range = info?.cutoff?.[m.id]
    if (dynamic || targets.length || val(m, 'key'))
      paint(info?.controls, soundingPitch(part(m.id), info), range)
    if (!travel) return
    if (!range || range.low >= range.high) return travel('')
    const rate = editor.audio?.sampleRate || 48000
    const x = (value) => (360 * cut.fraction(value * rate)).toFixed(2)
    travel('M' + x(range.low) + ' 0H' + x(range.high) + 'V100H' + x(range.low) + 'Z')
  })

  const display = div('display', g)
  const input = filterInput(m)
  if (big || input) {
    const types =
      big &&
      models(m, (kind, patch, info) => {
        if (!kind || kind === m.kind) {
          other = null
          ghost('')
          return
        }
        if (!info || other?.kind !== kind) other = exchanged(m, kind, patch)
        if (!info) return paint(null)
        // the trial reuses the same module id, with its own port order.
        const played = info.controls?.[m.id]
        const model = { ...other }
        if (played)
          fields[kind].forEach((k, i) => {
            model[k] = played[i] ?? model[k]
          })
        const rate = editor.audio?.sampleRate || 48000
        const pitch = soundingPitch(part(m.id), info)
        ghost(response(model, pitch, rate, cut, null, info.cutoff?.[m.id]).path)
      })
    display.append(row('filter-tools', types && div('filter-engines', types), input))
  }
  return row('module-content filter-editor', display, div('parameters', ...controls(m, big)))
}
