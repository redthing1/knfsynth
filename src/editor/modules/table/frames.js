import { div, row, span, short, mark, pressed } from '../../fabric/elements.js'
import { canvas, curve } from '../../fabric/plot.js'
import { openCommands, onContext } from '../../fabric/menu.js'
import {
  grid,
  addRow,
  currentRow,
  frameData,
  current,
  select,
  setPosition,
  frameActions,
  add,
  insertion
} from './actions.js'
import { scanMap, rowPanel, blendControl } from './scan.js'
import { moveFrame, cycleScale, rowSpace } from '../../model/wavetable.js'
import { editor, val, signal } from '../../workspace/context.js'
import { drag } from '../../workspace/controls.js'
import { activePlot, live } from '../../workspace/live.js'
import { into } from '../../workspace/scroll.js'
import { openDrawing } from '../../workspace/navigation.js'

export function cyclePath(samples, scale = cycleScale(samples)) {
  const n = samples.length
  return curve(n, (t) => 0.5 - (0.46 * samples[Math.round(t * n) % n]) / scale)
}

const percent = (x) => +(x * 100).toFixed(2) + '%'
const point = (el, t) => (el.style.left = t * 100 + '%')

function positionRail(m, compact) {
  const s = editor.session
  const start = span('scan-base')
  const now = span('scan-live')
  now.hidden = true
  const dots = frameData(m).map((_, i) => {
    const el = short(
      'Frame ' + (i + 1),
      '',
      () => {
        select(m, i)
        if (compact) openDrawing(m)
      },
      'frame-point'
    )
    return live(el, (n) => {
      const at = frameData(m)[i].at
      point(n, at)
      pressed(n, !compact && i === current(m))
      n.title = 'Edit frame ' + (i + 1) + ' · ' + percent(at) + (compact ? '' : ' · Drag to move')
    })
  })
  const bar = mark(
    div('cycle-rail', span('scan-track'), start, now, dots),
    'Drag to scan the wavetable'
  )
  drag(
    bar,
    'Scan wavetable',
    ({ ev }) => {
      const i = dots.indexOf(ev.target)
      if (i >= 0) {
        if (compact) return false
        select(m, i)
      }
      return { i }
    },
    (p, { i }) => {
      if (i < 0) s.update(m, 'seek', 100 * p.x)
      else if (Math.abs(p.dx * p.w) > 2)
        s.reshape(m, (data) => moveFrame(frameData(m, data), i, p.x))
    }
  )
  live(bar, () => point(start, val(m, 'seek') * 0.01))
  activePlot(bar, m, (info) => {
    const x = signal(m, 'seek', info?.controls)
    now.hidden = Math.abs(x - val(m, 'seek')) < 0.01
    if (!now.hidden) point(now, x * 0.01)
  })
  return bar
}

export function tableLink(m) {
  const { rows } = grid(m)
  const multi = rows.length > 1
  const label = multi ? rows.length + ' rows' : frameData(m).length
  const edit = short('Edit frames', 'Edit ' + label, () => openDrawing(m))
  return row(
    'table-link',
    blendControl(m, true),
    multi ? scanMap(m, 'tone') : positionRail(m, true),
    edit
  )
}

function thumbnail(m, i, list) {
  const plot = canvas('', 'cycle-thumb')
  const draw = plot.trace()
  const label = span('cycle-percent')
  const button = short(
    'Edit frame ' + (i + 1),
    [span('cycle-index', i + 1), plot, label],
    () => select(m, i),
    'frame-tab'
  )
  onContext(button, (_, point) => {
    select(m, i)
    return openCommands(button, 'Frame ' + (i + 1), frameActions(m), point)
  })
  let previous
  return live(button, (el) => {
    const { at, samples } = frameData(m)[i]
    const selected = i === current(m)
    if (selected && el.getAttribute('aria-pressed') !== 'true') into(el, list)
    pressed(el, selected)
    el.tabIndex = selected ? 0 : -1
    const title = percent(at)
    if (label.textContent !== title) label.textContent = title
    if (samples !== previous || selected) draw(cyclePath(samples))
    previous = samples
  })
}

export function filmstrip(m) {
  const list = div('cycle-list')
  const cells = frameData(m).map((_, i) => thumbnail(m, i, list))
  list.append(...cells)
  list.addEventListener('keydown', (e) => {
    const i = current(m)
    const last = cells.length - 1
    const next = {
      ArrowLeft: Math.max(0, i - 1),
      ArrowRight: Math.min(last, i + 1),
      Home: 0,
      End: last
    }[e.key]
    if (e.key === 'Enter') {
      e.preventDefault()
      setPosition(m)
    }
    if (next == null) return
    e.preventDefault()
    select(m, next)
    cells[next].focus()
  })
  const plus = short('Add frame at Position', '+ Frame', () => add(m))
  live(plus, (el) => {
    const spot = insertion(m)
    el.disabled = spot < 0
    el.title = el.disabled ? 'No room for a new frame' : 'Add frame at ' + percent(spot)
  })
  const addLine = short('Duplicate selected row', '+ Row', () => addRow(m))
  live(addLine, (el) => {
    el.disabled = rowSpace(grid(m), currentRow(m)) < 0
  })
  const strip = div('cycle-selector', list, positionRail(m, false))
  return row('table-navigator', rowPanel(m), strip, div('table-add', plus, addLine))
}
