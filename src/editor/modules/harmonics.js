import { math } from '../../host/wasm/module.js'
import { limits, defs } from '../../knf/patch/catalog.js'
import { cmd, mark } from '../fabric/elements.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { fmt } from '../fabric/parameter.js'
import { canvas, svg } from '../fabric/plot.js'
import { clamp, incoming } from '../model/patch.js'
import { harmonicPages as tabs } from '../model/pages.js'
import { editor, signal, val } from '../workspace/context.js'
import { drag, segments } from '../workspace/controls.js'
import { listenAcross } from '../workspace/listen_path.js'
import { activePlot, live, refresh } from '../workspace/live.js'
import { read } from '../workspace/readout.js'

const count = limits.harmonics
const at = (x) => clamp(Math.floor(x * count), 0, count - 1)
const pageOf = (m) => editor.view.frames[m.id] ?? 'A'
const rowOf = (page) => (page === 'Split' ? 0 : tabs.indexOf(page))
const hints = {
  A: 'Draw spectrum A',
  B: 'Draw spectrum B',
  Pace: 'When each harmonic reaches B as Morph rises',
  Split: 'Set the first high harmonic'
}
const controls = ['morph', 'tilt', 'odd', 'top', 'low']

export function frameSwitch(m) {
  return segments(
    'Edit spectrum',
    tabs,
    pageOf(m),
    (name) => {
      editor.view.frames[m.id] = name
      refresh()
    },
    {
      style: 'tone-pages',
      inspect(b, i) {
        b.title = hints[tabs[i]]
      }
    }
  )
}

function paceValue(v) {
  if (!v) return 'Together'
  return fmt(100 * Math.abs(v)) + (v > 0 ? '% early' : '% late')
}

function describe(page, i, v) {
  read('Harmonic ' + (i + 1), page === 'Pace' ? paceValue(v) : fmt(100 * v) + '%')
}

function shapeMenu(m, plot) {
  onContext(plot, (_, point) => {
    const name = pageOf(m)
    const k = rowOf(name)
    const rect = plot.getBoundingClientRect()
    const i = point ? at((point.x - rect.left) / rect.width) : 0
    const edit = (label, fn) => cmd(label, () => editor.session.reshape(m, fn))
    const items = []
    if (name !== 'Split' && val(m, 'frames')[k]?.[i]) {
      items.push(
        edit('Reset harmonic ' + (i + 1), (data) => {
          data[k][i] = 0
        })
      )
    }

    if (name === 'Split') {
      items.push(
        cmd('Reset split', () => editor.session.update(m, 'split', defs.wave.split.initial))
      )
    } else if (name === 'Pace') {
      const sweep = (direction) => (data) => {
        data[k] = data[0].map((_, i) => direction * ((2 * i) / (count - 1) - 1))
      }
      items.push(
        edit('Highs first', sweep(1)),
        edit('Lows first', sweep(-1)),
        edit('Together', (data) => {
          data.length = k
        })
      )
    } else {
      items.push(
        edit('Copy ' + tabs[1 - k] + ' to ' + name, (data) => {
          data[k] = data[1 - k].slice()
        }),
        edit('Clear ' + name, (data) => data[k].fill(0))
      )
    }
    return openCommands(plot, name, items, point)
  })
}

function paint(m, plot) {
  drag(
    plot,
    'Draw harmonics',
    (q) => ({ i: at(q.x), single: q.ev.shiftKey, page: pageOf(m) }),
    (q, state) => {
      const i = state.single ? state.i : at(q.x)
      if (state.page === 'Split') {
        editor.session.update(m, 'split', i + 1)
        return
      }
      const pace = state.page === 'Pace'
      const bend = clamp((0.5 - q.y) / 0.46, -1, 1)
      const value = pace ? (Math.abs(bend) < 0.065 ? 0 : bend) : clamp((0.95 - q.y) / 0.91) ** 2
      const v = q.ev.altKey ? 0 : value
      editor.session.reshape(m, (data) => {
        const row = (data[rowOf(state.page)] ??= Array(count).fill(0))
        const step = Math.sign(i - state.i)
        for (let j = state.i + step; j !== i; j += step)
          row[j] = state.v + ((v - state.v) * (j - state.i)) / (i - state.i)
        row[i] = v
      })
      state.i = i
      state.v = v
      describe(state.page, i, v)
    }
  )
}

export function harmonics(m) {
  const plot = canvas('', 'bars harmonics')
  const width = 360 / count
  const cursor = svg('rect', { class: 'tone-cursor', width, height: 100 })
  plot.svg.append(cursor)
  const bars = Array.from({ length: count }, (_, i) => {
    const x = width * (i + 0.1)
    const column = svg('rect', { x, width: width * 0.8, class: 'column' })
    const dot = svg('path', { class: 'bar-end', d: 'M' + x + ' 0h' + width * 0.8 })
    plot.svg.append(column, dot)
    return { column, dot }
  })
  const marker = plot.trace('split-line')
  let selected = 0
  listenAcross(plot, m, 'harmonic', {
    at,
    current: () => selected,
    order: () => bars.keys(),
    select(i) {
      selected = i
      cursor.setAttribute('x', i * width)
      const page = pageOf(m)
      describe(page, i, val(m, 'frames')[rowOf(page)]?.[i] ?? 0)
    }
  })

  function draw(liveControls) {
    const page = pageOf(m)
    const pace = page === 'Pace'
    const split = val(m, 'split') - 1
    const frames = val(m, 'frames')
    const row = frames[rowOf(page)]
    const settings = { frames }
    for (const key of controls) settings[key] = signal(m, key, liveControls)
    const levels = math.levels(settings)
    if (!liveControls) {
      const hint = pace ? 'Up for B earlier · Down for B later' : hints[page]
      mark(plot, hint + ' · Shift for one · M to listen')
      plot.classList.toggle('pace', pace)
      marker(pace ? 'M0 50H360' : 'M' + split * width + ' 2v96')
    }
    for (let i = 0; i < count; i++) {
      const { column, dot } = bars[i]
      const gain = i >= split ? settings.top : settings.low
      if (!liveControls) {
        const v = row?.[i] ?? 0
        const height = pace ? 46 * Math.abs(v) : 2 + 91 * Math.sqrt(v)
        column.setAttribute('height', height)
        column.setAttribute('y', pace ? 50 - Math.max(0, 46 * v) : 97 - height)
        column.classList.toggle('upper', pace ? v > 0 : i >= split)
        column.classList.toggle('silenced', gain === 0)
      }
      const y = 96 - 93 * Math.sqrt(clamp(levels[i] * gain * 0.01))
      dot.setAttribute('transform', 'translate(0 ' + y + ')')
    }
  }
  live(plot, () => draw())
  if (incoming(editor.session.p, m.id).some((r) => controls.includes(r.key)))
    activePlot(plot, m, (i) => draw(i?.controls))
  shapeMenu(m, plot)
  paint(m, plot)
  return plot
}
