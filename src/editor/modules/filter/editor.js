import { response, filterDrag, probe, ringing } from './curve.js'
import { comparison } from './comparison.js'
import { dipHandle } from './dip.js'
import { liftHandle } from './lift.js'
import { vowelFields, vowelHandles } from './vowel.js'
import { filterInput } from './input.js'
import { defs, filterEngines, fields, labels } from '../../../knf/patch/catalog.js'
import { group, select } from '../../fabric/controls.js'
import { div, row, span, $ } from '../../fabric/elements.js'
import { Parameter, freq } from '../../fabric/parameter.js'
import { canvas, fill } from '../../fabric/plot.js'
import { clamp, incoming } from '../../model/patch.js'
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
import { choice, pair, drag, plotField } from '../../workspace/controls.js'
import { live, motion, activePlot } from '../../workspace/live.js'
import { namedStops } from '../../workspace/stops.js'
import { inspectModels, inspectSettings } from '../../workspace/model_comparison.js'
import { switchType } from '../../workspace/module_items.js'

function attenuation(m, label, key, description, range = 24) {
  const meter = span('saturation')
  label.title = description + ' · 0–' + range + ' dB'
  label.classList.add('pre-gain')
  label.append(meter)
  let peak = 0,
    at = 0
  return motion(label, (info) => {
    // a pluck can be over in a single frame. give light compression
    // enough travel on the short scale, then let the peak fall away.
    const loss = Math.sqrt(clamp((info[key]?.[m.id] || 0) / range))
    const elapsed = info.seconds - at
    const held = elapsed < 0 ? 0 : peak - 2.5 * Math.max(0, elapsed - 0.1)
    if (loss >= held) {
      peak = loss
      at = info.seconds
    }
    meter.style.width = Math.round(100 * Math.max(loss, held)) + '%'
  })
}

export function loopMeter(m, control) {
  attenuation(m, $('.kf-caption', control), 'loss', 'Peak attenuation in the return', 30)
}

function metered(m, key = 'push') {
  const control = pair(m, key)
  const label = $('.pair-name', control)
  if (key === 'cells')
    attenuation(m, label, 'cells', 'Peak attenuation between stages', 16)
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
    const cells = fields[m.kind].includes('cells') ? [metered(m, 'cells')] : []
    const range = stops('bassFocus', [
      { name: 'Full range', text: 'Full' },
      { name: 'Lows only', text: 'Lows' }
    ])
    const boost = big
      ? [row('pair boost-range', span('pair-name', 'Boost'), range)]
      : [pair(m, 'bass'), range]
    return [poles, metered(m), ...cells, ...boost, ...common]
  }
  return [
    stops('morph', ['Low', 'Mid', 'High']),
    stops('band', ['Notch', 'Band']),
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
  const tick = g.trace('filter-tick')
  const point = g.handle()
  const cut = param(m, 'cut')
  const lift = rise && liftHandle(g, m, cut)
  const vowel = m.kind === 'filter' && vowelHandles(g, m, cut)
  const dip = 'poles' in m && dipHandle(g, m, cut, point)
  const secondary = lift || vowel || dip
  const inspect = probe(g, m, { handle: secondary, pitches: () => [cut] })
  const compare = comparison(g, m, cut)
  const resonance = param(m, 'q')
  const targets = incoming(editor.session.p, m.id)
  if (targets.length) tint(g, getSource(targets[0].from))
  let saved, corner, scale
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
    const height = 0.91 - 0.82 * resonance.fraction()
    const formants = vowel && vowel.draw()
    corner = formants ? undefined : current
    scale = formants ? 1 : pitchOffset(cut, key, (k) => model[k]).scale
    tick(corner?.path || '')
    if (formants) {
      point.element.hidden = true
      g.text(freq(tuning.cutoff) + ' · ' + freq(tuning.second))
    } else {
      if (!dip) point(cut.fraction(), height)
      else if (!controls) dip.draw(model, tuning, key, rate, height)
      const from = corner ? freq(cut.value) + ' → ' : ''
      g.text(from + pitch(cut, tuning))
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
      return filterDrag({ m, cut, q: resonance, corner, scale }, start)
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
    const types = big && models(m, compare.model)
    display.append(row('filter-tools', types && div('filter-engines', types), input))
  }
  return row(
    'module-content filter-editor',
    display,
    div('parameters', ...controls(m, big, compare))
  )
}
