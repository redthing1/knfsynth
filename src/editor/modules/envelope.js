import { math } from '../../host/wasm/module.js'
import { inputContour } from '../../knf/patch/catalog.js'
import { $, div, row, span, gap } from '../fabric/elements.js'
import { menu } from '../fabric/controls.js'
import { symbol } from '../fabric/symbols.js'
import { bendFields, stageBend } from '../model/envelope_shape.js'
import { val, param, signal, part as viewPart, editor } from '../workspace/context.js'
import { choice, number, pair } from '../workspace/controls.js'
import { namedStops } from '../workspace/stops.js'
import { live, motion, triggerAge } from '../workspace/live.js'
import { contour } from './envelope/graph.js'
import { track } from './envelope/track.js'

function duration(m) {
  const field = pair(m, 'duration')
  const help = 'Stretch the next hit after onset'
  field.title = help
  $('[data-control]', field).title = help
  return field
}

function start(m) {
  const field = choice(m, 'clock', { arrows: false })
  field.classList.add('envelope-start')
  if (m.kind === 'contour')
    live(field, (node) => {
      node.hidden = inputContour(m)
    })
  return field
}

function bends(m, large) {
  const state = editor.view.together?.pages ?? editor.view.pages
  const keys = Object.keys(bendFields).filter((key) => !large || key !== 'ease')
  const label = span('')
  const select = menu('Envelope bend', choices, label, 'flat bend')
  select.append(symbol('down'))
  const line = row('pair', select, gap())
  let current

  function choose(key) {
    key = stageBend[key] || key
    if (!keys.includes(key) || key === current) return
    if (current) line.lastChild.remove()
    current = key
    if (key === 'curve') state.delete(m.id)
    else state.set(m.id, key)
    label.textContent = bendFields[key]
    line.append(number(m, key))
  }
  function choices() {
    return keys.map((key) => ({
      name: param(m, key).name,
      hint: param(m, key).format(),
      current: key === current,
      action: () => choose(key)
    }))
  }
  const saved = state.get(m.id)
  choose(keys.includes(saved) ? saved : 'curve')
  return { line, choose }
}

function controls(m, large = true) {
  const amp = m.kind === 'amp'
  const bend = bends(m, large)
  const { plot, fields } = contour(m, bend.choose)
  const graph = div('display', plot)
  const sliders = row(large ? 'adsr' : 'env-slides', fields)
  const timing = amp ? [pair(m, 'length', 'Hold'), duration(m)] : [pair(m, 'wait', 'Delay')]
  const content = large
    ? row(
        'module-content',
        graph,
        sliders,
        div('parameters', ...timing, bend.line, pair(m, 'ease', bendFields.ease))
      )
    : div('motion-envelope', graph, sliders, row('extras', ...timing, bend.line))
  content.showField = bend.choose
  return content
}

// keep the last stroke on screen between played or auditioned notes.
function velocity(m) {
  const owner = viewPart(m.id)
  const output = editor.session.p.main
  const left = span(''),
    right = span('')
  const values = row('velocity-values', left, right)
  const db = (x) => (Math.round(200 * Math.log10(x)) / 10).toFixed(1)
  let played, lastGain, lastOut, preview

  function show(controls) {
    if (!played) return
    const gain = math.touch(played / 127, output.velocity, output.floor)
    const out = controls?.[m.id]
      ? signal(m, 'velocityOut', controls)
      : (preview ?? val(m, 'velocityOut'))
    if (gain === lastGain && out === lastOut) return
    lastGain = gain
    lastOut = out
    const amp = math.ampTouch(gain, out)
    left.textContent = db(amp)
    right.textContent = db(gain / amp)
  }
  function hear(info) {
    if (info && triggerAge(info, owner) < 0) return
    if (info) played = info.timing[owner.id].velocity
    show(info?.controls)
  }

  function compare(value, patch, info) {
    preview = value
    hear(info)
  }

  const strip = namedStops(m, 'velocityOut', ['Amp', 'Out'], compare, { assigned: true })
  const title = span('kf-caption', 'Velocity', span('velocity-unit', ' dB'))
  const box = div('amp-velocity', title, strip, values)
  values.title = 'Velocity gain at Amp and Part out'
  live(box, () => show())
  return motion(box, hear)
}

export const envelope = { start, track, controls, duration, velocity }
