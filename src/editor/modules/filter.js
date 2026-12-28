import { filterInput } from './filter_input.js'
import { math } from '../../host/wasm/module.js'
import {
  filterEngines,
  ringingFilters,
  resonanceOnset,
  fields,
  labels,
  carries
} from '../../knf/patch/catalog.js'
import { group, select } from '../fabric/controls.js'
import { div, row, span, $, $$ } from '../fabric/elements.js'
import { freq, Parameter } from '../fabric/parameter.js'
import { canvas, curve, fill } from '../fabric/plot.js'
import { replace } from '../model/compose.js'
import { clamp, incoming, copy, lookup, read } from '../model/patch.js'
import { val, param, signal, part, tint, get, editor, soundingPitch } from '../workspace/context.js'
import { choice, pair, drag } from '../workspace/controls.js'
import { live, motion, activePlot } from '../workspace/live.js'
import { switchType } from '../workspace/module_items.js'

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

function edgeMeters(m) {
  return row(
    'edge-loss',
    attenuation(m, span('', 'Out'), 'loss', 'Attenuation at the output tap'),
    attenuation(m, span('', 'Loop'), 'cells', 'Further attenuation inside the resonant loop')
  )
}

function stops(m, key, names) {
  return group(param(m, key), { style: 'shapes', options: names.map((name) => ({ name })) })
}

function controls(m, big) {
  const single = (key) => choice(m, key, { arrows: false })
  const common = big ? [pair(m, 'trim')] : []
  if (m.kind === 'filter') return [single('type'), ...common]
  if (m.kind === 'edge') {
    const type = choice(m, 'type', {
      group: true,
      options: [
        { name: 'Low pass', text: 'LP 12' },
        { name: 'High pass', text: 'HP 6' }
      ]
    })
    return [type, pair(m, 'push'), ...(big ? common : [pair(m, 'key')]), edgeMeters(m)]
  }
  if (m.kind === 'ladder' || m.kind === 'transistor') {
    const poles = big ? choice(m, 'poles', { group: true }) : single('poles')
    const cells = m.kind === 'transistor' ? [metered(m, 'cells')] : []
    const bass = big ? [] : [pair(m, 'bass')]
    return [poles, metered(m), ...cells, ...bass, ...common]
  }
  return [
    stops(m, 'morph', ['Low', 'Mid', 'High']),
    stops(m, 'band', ['Notch', 'Band']),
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
  const mode = group(engine)
  for (const [i, btn] of $$('[role=radio]', mode).entries()) {
    if (i === current) continue
    btn.title =
      'Preview response · click to exchange ' + (editor.session.kit ? 'both strokes' : 'filter')
    for (const event of ['pointerenter', 'focus'])
      btn.addEventListener(event, () => preview(filterEngines[i]))
    for (const event of ['pointerleave', 'blur']) btn.addEventListener(event, () => preview(null))
  }
  return [mode, select(engine)]
}

function exchanged(m, kind) {
  const p = copy(editor.session.p)
  const next = lookup(p, m.id)
  replace(p, next, kind)
  const other = { kind }
  for (const k of fields[kind]) other[k] = read(p, next, k, editor.session.scopeFor(m))
  return other
}

function response(model, key, rate, cut) {
  const at = cut.fraction(math.cutoff(model, key, rate))
  const height = (t) => {
    const [re, im] = math.transfer(model, cut.min * (cut.max / cut.min) ** t, key, rate)
    return clamp(0.4 - 0.31 * Math.log10(Math.max(0.001, Math.hypot(re, im))), 0.06, 0.94)
  }
  // sample the exact cutoff, even when a narrow notch lies between pixels.
  const left = curve(Math.max(1, Math.round(at * 148)), height, 0, at)
  const right = curve(Math.max(1, Math.round((1 - at) * 148)), height, at, 1)
  return left + 'L' + right.slice(1)
}

export function filterBody(m, big) {
  const g = canvas('Drag horizontally for cutoff, vertically for resonance', 'filter')
  const travel = m.driver && g.trace('fm-range')
  if (travel) g.title += ' · Band shows the played FM range'
  const base = g.trace('base-line')
  const area = g.trace('shade')
  const line = g.trace()
  const point = g.handle()
  const ghost = g.trace('other-filter')
  const cut = param(m, 'cut')
  const resonance = param(m, 'q')
  const targets = incoming(editor.session.p, m.id)
  if (targets.length) tint(g, get(targets[0].from))
  if (m.kind !== 'filter') g.title += ' · small-signal curve'
  let other, saved
  function paint(controls, key = soundingPitch(part(m.id))) {
    const rate = editor.audio?.sampleRate || 48000
    const model = { kind: m.kind }
    for (const k of fields[m.kind]) {
      model[k] = k === 'on' ? 1 : signal(m, k, controls)
      if (other && carries(m.kind, other.kind, k)) other[k] = model[k]
    }
    const path = response(model, key, rate, cut)
    if (other) ghost(response(other, key, rate, cut))
    if (!controls) saved = path
    base(controls ? saved : '')
    line(path)
    area(fill(path))
    point(cut.fraction(), 0.91 - 0.82 * resonance.fraction())
    const ringing = ringingFilters.includes(m.kind) && model.q > resonanceOnset
    g.text(freq(math.cutoff(model, key, rate)) + (ringing ? ' · Ring' : ''))
  }
  drag(
    g,
    'Shape filter',
    () => true,
    (q) => {
      editor.session.update(m, 'cut', cut.at(q.x))
      editor.session.update(m, 'q', resonance.at((0.91 - q.y) / 0.82))
    }
  )
  live(g, () => paint(null))
  activePlot(g, m, (info) => {
    if (targets.length || val(m, 'key')) paint(info?.controls, soundingPitch(part(m.id), info))
    if (!travel) return
    const range = info?.cutoff?.[m.id]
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
      models(m, (kind) => {
        other = kind && exchanged(m, kind)
        if (!other) ghost('')
        else paint(null)
      })
    display.append(row('filter-tools', types && div('filter-engines', types), input))
  }
  return row('module-content filter-editor', display, div('parameters', ...controls(m, big)))
}
