import { defs, driveHarmonics } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { cmd, div, pressed, row, short, span } from '../fabric/elements.js'
import { resetGesture } from '../fabric/input.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { listenAlone } from '../model/choices.js'
import { address, clamp } from '../model/patch.js'
import { columnAt, stroke } from '../model/stroke.js'
import { editor, param, val } from '../workspace/context.js'
import { drag, number, plotField } from '../workspace/controls.js'
import { live, motion, plotChanges, refresh } from '../workspace/live.js'
import { inspectCandidates } from '../workspace/model_comparison.js'
import { showParam } from '../workspace/readout.js'

const count = driveHarmonics.length
const index = (x) => columnAt(x, count)
const height = 0.46 / 100
const top = (v) => 0.5 - height * v
const scale = (y) => clamp((0.5 - y) / height, -100, 100)

function paint(m, plot, level) {
  const bars = plot.trace('coefficients')
  plot.trace('gate-line')('M0 50H360')
  const edges = plot.trace('bar-ends')
  const played = plot.trace('bar-motion')
  const draw = plotChanges(m, driveHarmonics, (values) => {
    let fill = '',
      caps = '',
      moves = ''
    for (const [i, key] of driveHarmonics.entries()) {
      const x = (i + 0.15) / count
      const width = (360 * 0.7) / count
      const base = val(m, key)
      const end = plotPoint(x, top(base), true) + 'h' + width
      fill += end + 'V50h-' + width + 'Z'
      caps += end
      if (Math.abs(base - values[key]) > 0.05)
        moves += plotPoint(x, top(values[key]), true) + 'h' + width
    }
    bars(fill)
    edges(caps)
    played(moves)

    const trim = Math.round(200 * Math.log10(math.driveScale(values))) / 10
    const name = trim ? trim + ' dB' : ''
    if (level.textContent !== name) level.textContent = name
  })
  live(plot, () => draw())
  motion(plot, (info) => draw(info))
}

function only(key) {
  return Object.fromEntries(driveHarmonics.map((k) => [k, k === key ? 100 : 0]))
}

function actions(m, selected) {
  const change = (label, get) =>
    cmd(label, () => {
      const s = editor.session
      s.begin(label, m)
      for (const key of driveHarmonics) s.update(m, key, get(key))
      s.finish()
    })
  const isolated = only(selected)
  return [
    change('Only ' + defs.drive[selected].name, (key) => isolated[key]),
    change('Reverse signs', (key) => -val(m, key)),
    change('Reset harmonics', (key) => defs.drive[key].initial)
  ]
}

function pencil(m, plot, select) {
  plotField(plot, m, ({ x }) => driveHarmonics[index(x)])
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  plot.plotActions = ({ key }) => {
    select(key)
    return actions(m, key)
  }
  drag(
    plot,
    'Draw harmonics',
    (q) => {
      const start = index(q.x)
      const key = driveHarmonics[start]
      select(key)
      return { owner: m, start: q, initial: val(m, key), fine: q.ev.shiftKey }
    },
    (q, a) => {
      if (!a.stroke) {
        if (Math.hypot(q.dx * q.w, q.dy * q.h) < 2) return
        a.stroke = stroke(
          editor.session,
          m,
          driveHarmonics,
          a.fine ? undefined : (y) => (Math.abs(0.5 - y) * q.h < 2 ? 0 : scale(y))
        )
        if (!a.fine) a.stroke(a.start.x, a.start.y)
      }
      const i = index(a.fine ? a.start.x : q.x)
      if (a.fine) a.stroke(a.start.x, clamp(a.initial - 20 * q.dy, -100, 100))
      else a.stroke(q.x, q.y)
      const key = driveHarmonics[i]
      select(key)
      showParam(param(m, key))
    }
  )
}

export function driveWeights(m, compare) {
  const state = (editor.view.together || editor.view).pages
  const plot = canvas('Draw harmonics · Shift for one amount', 'drive-weights')
  const field = span('harmonic-amount')
  const label = span('pair-name')
  const level = span('drive-trim')
  level.title = 'Harmonic gain compensation'
  const readout = row('pair drive-readout', label, field, level)
  const cursor = plot.handle('', 'harmonic-cursor')
  const reference = (key) => ({ ...only(key), mix: 100 })
  const prepare = (key) => listenAlone(editor.session, m, reference(key))
  const inspect = inspectCandidates(
    driveHarmonics,
    prepare,
    (key, patch, info) => {
      if (!info) compare(key && reference(key))
    },
    { tip: 'Alone at 100%' }
  )
  const buttons = driveHarmonics.map((key, i) => {
    const name = defs.drive[key].name
    const button = short(name, name, () => select(key), 'flat')
    button.dataset.control = button.dataset.target = address(m, key)
    button.parameter = param(m, key)
    inspect(button, i)
    return button
  })
  const axis = row('drive-axis', buttons)
  const panel = div('display drive-harmonics', plot, axis)
  let current

  function select(key) {
    if (key === current) return
    current = key
    state.set(m.id, key)
    const i = driveHarmonics.indexOf(key)
    cursor((i + 0.5) / count, 0)
    for (const [j, button] of buttons.entries()) pressed(button, i === j)
    label.textContent = defs.drive[key].name
    field.replaceChildren(number(m, key))
    refresh()
  }

  paint(m, plot, level)
  pencil(m, plot, select)
  const initial = state.get(m.id)
  select(driveHarmonics.includes(initial) ? initial : driveHarmonics[0])
  return { panel, readout, select }
}
