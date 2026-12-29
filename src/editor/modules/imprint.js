import { defs, imprintBands } from '../../knf/patch/catalog.js'
import { div, gap, mark, row, short, span } from '../fabric/elements.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { resetGesture } from '../fabric/input.js'
import { drawImprint, freezeImprint } from '../model/imprint.js'
import { clamp } from '../model/patch.js'
import { editor, param, val } from '../workspace/context.js'
import { drag, plotField } from '../workspace/controls.js'
import { live, motion } from '../workspace/live.js'
import { showParam } from '../workspace/readout.js'
import { detector } from './dynamics.js'

const count = imprintBands.length
const { min, max } = defs.imprint[imprintBands[0].key]
const y = (db) => clamp((max - db) / (max - min))
const index = (x) => clamp(Math.floor(x * count), 0, count - 1)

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

export function imprint(m) {
  const { plot, draw } = toneDisplay('Draw tone')
  const reading = span('tone-reading')
  const s = editor.session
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

  function paint() {
    const follow = val(m, 'motion')
    const caption = follow ? 'Freeze' : 'Resume'
    if (freeze.textContent !== caption) {
      freeze.textContent = caption
      mark(freeze, follow ? 'Freeze tone' : 'Resume following')
    }
    freeze.disabled = !!follow && !source
    draw((i, key) => (follow === 100 && source ? source[i] : val(m, key)), output)
  }
  live(plot, paint)
  motion(plot, (info) => {
    const result = info.imprint?.[m.id]
    if (!result || info.preview) return
    if (result.level > 0.001) source = result.source
    output = result.output
    paint()
  })
  function inspect(i) {
    const { key } = imprintBands[i]
    const p = param(m, key)
    const db = val(m, 'motion') === 100 && source ? source[i] : p.value
    reading.textContent = p.name + ' · ' + db.toFixed(1) + ' dB'
  }
  plot.addEventListener('pointermove', (e) => {
    if (e.buttons) return
    const { left, width } = plot.getBoundingClientRect()
    inspect(index((e.clientX - left) / width))
  })
  plot.addEventListener('pointerleave', () => (reading.textContent = ''))
  plotField(plot, m, ({ x }) => imprintBands[index(x)].key)
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  drag(
    plot,
    'Draw tone',
    (start) => ({ start }),
    (q, state) => {
      const i = index(q.x)
      inspect(i)
      if (!state.draw) {
        if (Math.hypot(q.dx * q.w, q.dy * q.h) < 3) return
        state.draw = drawImprint(s, m, source)
        state.draw(index(state.start.x), max - state.start.y * (max - min))
      }
      state.draw(i, max - q.y * (max - min))
      showParam(param(m, imprintBands[i].key))
    }
  )
  const input = detector(m, gap(), reading, freeze)
  return row('module-content', div('display', plot, input))
}
