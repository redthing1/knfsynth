import { defs, imprintBands } from '../../knf/patch/catalog.js'
import { div, mark, pressed, row, short } from '../fabric/elements.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { resetGesture } from '../fabric/input.js'
import { listenFixed } from '../model/choices.js'
import { drawImprint, freezeImprint, imprintEnd } from '../model/imprint.js'
import { clamp } from '../model/patch.js'
import { columnAt } from '../model/stroke.js'
import { editor, param, val } from '../workspace/context.js'
import { drag, fader, plotField } from '../workspace/controls.js'
import { live, motion } from '../workspace/live.js'
import { inspectCandidates } from '../workspace/model_comparison.js'
import { showParam } from '../workspace/readout.js'
import { detector } from './dynamics.js'

const count = imprintBands.length
const { min, max } = defs.imprint[imprintBands[0].key]
const y = (db) => clamp((max - db) / (max - min))
const index = (x) => columnAt(x, count)

export function toneDisplay(title) {
  const plot = canvas(title, 'imprint-plot')
  const bars = plot.trace('tone-bands')
  const outline = plot.trace('tone-line')
  plot.trace('base-line')('M0 ' + y(0) * 100 + 'H360')
  const applied = plot.trace('motion-line')
  function draw(at, output) {
    let fill = '',
      shape = '',
      played = ''
    for (const [i, { key }] of imprintBands.entries()) {
      const x = (i + 0.5) / count
      const level = y(at(i, key))
      const from = (i + 0.06) / count
      const end = ((i + 0.94) * 360) / count
      fill += plotPoint(from, level, true) + 'H' + end + 'V100H' + from * 360 + 'Z'
      shape += plotPoint(x, level, i === 0)
      if (output) played += plotPoint(x, y(output[i]), i === 0)
    }
    bars(fill)
    outline(shape)
    applied(played)
  }
  return { plot, draw }
}

export function toneMorph(p, slider, inspect) {
  const from = short('Tone 1', 'Tone 1', () => p.set(0), 'flat')
  const to = short('Tone 2', 'Tone 2', () => p.set(100), 'flat')
  inspect?.(from, 0)
  inspect?.(to, 1)
  const view = row('tone-morph', from, slider, to)
  view.select = () => {
    const end = imprintEnd(p.value)
    pressed(from, end === 'key')
    pressed(to, end === 'to')
  }
  return view
}

export function imprint(m) {
  const { plot, draw } = toneDisplay('Draw tone')
  const s = editor.session
  const compare = inspectCandidates(
    [0, 100],
    (morph) => listenFixed(s, m, { motion: 0, morph }),
    (morph, patch, info) => {
      if (!patch) return paint()
      const end = imprintEnd(morph)
      draw((i) => val(m, imprintBands[i][end]), info?.imprint?.[m.id]?.output)
    }
  )
  const blend = toneMorph(param(m, 'morph'), fader(m, 'morph', { horizontal: true }), compare)
  const keyAt = (i) => imprintBands[i][imprintEnd(val(m, 'morph'))]
  let source, output
  const freeze = short(
    'Freeze tone',
    'Freeze',
    () => {
      if (!val(m, 'motion')) s.update(m, 'motion', 100)
      else if (source) freezeImprint(s, m, source)
    },
    'key freeze-tone'
  )

  const input = detector(m)
  const controls = row('tone-controls', input, blend, freeze)
  function paint() {
    const active = val(m, 'motion') === 100 && source
    const end = imprintEnd(val(m, 'morph'))
    draw((i) => (active ? active[i] : val(m, imprintBands[i][end])), output)
  }
  live(plot, () => {
    const follow = val(m, 'motion')
    input.hidden = !follow
    blend.hidden = follow === 100
    if (!blend.hidden) blend.select()
    const caption = follow ? 'Freeze' : 'Resume'
    if (freeze.textContent !== caption) {
      freeze.textContent = caption
      mark(freeze, follow ? 'Freeze tone' : 'Resume following')
    }
    freeze.disabled = !!follow && !source
    paint()
  })
  motion(plot, (info) => {
    const result = info.imprint?.[m.id]
    if (!result || info.preview) return
    if (result.level > 0.001) {
      if (!source) freeze.disabled = false
      source = result.source
    }
    output = result.output
    paint()
  })
  function inspect(i) {
    const p = param(m, keyAt(i))
    const db = val(m, 'motion') === 100 && source ? source[i] : p.value
    plot.text(Math.round(imprintBands[i].hz) + ' Hz · ' + db.toFixed(1) + ' dB')
  }
  plot.addEventListener('pointermove', (e) => {
    if (e.buttons) return
    const { left, width } = plot.getBoundingClientRect()
    inspect(index((e.clientX - left) / width))
  })
  plot.addEventListener('pointerleave', () => plot.text(''))
  plotField(plot, m, ({ x }) => keyAt(index(x)))
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  drag(
    plot,
    'Draw tone',
    (start) => ({ start }),
    (q, state) => {
      const i = index(q.x)
      if (!state.draw) {
        if (Math.hypot(q.dx * q.w, q.dy * q.h) < 3) return
        state.draw = drawImprint(s, m, source)
        state.draw(state.start.x, max - state.start.y * (max - min))
      }
      state.draw(q.x, max - q.y * (max - min))
      inspect(i)
      showParam(param(m, keyAt(i)))
    }
  )
  return row('module-content', div('display', plot, controls))
}
