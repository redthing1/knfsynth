import { div, row, span, short, mark, pressed, icon } from '../../fabric/elements.js'
import { canvas } from '../../fabric/plot.js'
import { openCommands, onContext } from '../../fabric/menu.js'
import { drawingButton } from '../../library/browser.js'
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
import { moveFrame, rowSpace, offsetOf } from '../../model/wavetable.js'
import { overview } from './overview.js'
import { loadTable } from './load.js'
import { audioDrop } from '../../workspace/audio_file.js'
import { editor, val, sounding, betweenFrames } from '../../workspace/context.js'
import { drag, plotField } from '../../workspace/controls.js'
import { activePlot, live } from '../../workspace/live.js'
import { into } from '../../workspace/scroll.js'
import { listenAcross } from '../../workspace/listen_path.js'
import { openDrawing } from '../../workspace/navigation.js'

import { groupLink } from './group.js'
import { cycleTrace } from './spectrum.js'
const percent = (x) => +(x * 100).toFixed(2) + '%'
const point = (el, t) => (el.style.left = t * 100 + '%')

const dense = (m) => frameData(m).length > 9

function positionRail(m, compact) {
  if (dense(m)) return overview(m, compact)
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
  plotField(bar, m, () => 'seek')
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
    const x = sounding(m, 'seek', info)
    now.hidden = Math.abs(x - val(m, 'seek')) < 0.01
    if (!now.hidden) point(now, x * 0.01)
  })
  return bar
}

export function tableLink(m) {
  const { rows } = grid(m)
  const multi = rows.length > 1
  const label = multi ? rows.length + ' rows' : frameData(m).length + ' frames'
  const edit = short('Edit frames', 'Frames', () => openDrawing(m))
  edit.title = 'Edit frames · ' + label
  edit.dataset.drawingLink = ''
  return row(
    'table-link',
    drawingButton(m),
    blendControl(m, true),
    multi ? scanMap(m, 'tone') : positionRail(m, true),
    groupLink(m),
    edit
  )
}

function windowStart(at, count, size) {
  return Math.max(0, Math.min(count - size, at - Math.floor(size / 2)))
}

function thumbnail(m, index, list) {
  const plot = canvas('', 'cycle-thumb')
  const draw = cycleTrace(plot)
  const label = span('cycle-percent')
  const button = short(
    'Edit frame ' + (index() + 1),
    [span('cycle-index'), plot, label],
    () => select(m, index()),
    'frame-tab'
  )
  listenAcross(button, m, 'frame', {
    at: index,
    current: index,
    frame: (i) => offsetOf(grid(m).rows, currentRow(m)) + i,
    accept: (i) => select(m, i),
    step: (i, delta) => Math.max(0, Math.min(frameData(m).length - 1, i + delta))
  })
  onContext(button, (_, point) => {
    const i = index()
    select(m, i)
    return openCommands(button, 'Frame ' + (i + 1), frameActions(m), point)
  })
  return live(button, (el) => {
    const i = index()
    if (el.dataset.frame != i) {
      el.dataset.frame = i
      el.firstChild.textContent = i + 1
      mark(el, 'Edit frame ' + (i + 1) + ' · M to listen')
    }
    const { at, samples } = frameData(m)[i]
    const selected = i === current(m)
    if (dense(m)) {
      const count = frameData(m).length
      const within = (size) => {
        const start = windowStart(current(m), count, size)
        return i >= start && i < start + size
      }
      const show = selected ? 1 : within(3) ? 3 : within(5) ? 5 : 7
      if (el.dataset.min != show) el.dataset.min = show
    } else if (selected && el.getAttribute('aria-pressed') !== 'true') into(el, list)
    const pair = betweenFrames(m)
    const s = editor.session
    const heard =
      s.monitor === m.id &&
      s.band === 'frame' &&
      s.monitorIndex === offsetOf(grid(m).rows, currentRow(m)) + i
    el.classList.toggle('heard', heard)
    el.classList.toggle('paired', !!pair && (pair.left === i || pair.left + 1 === i))
    pressed(el, selected)
    el.tabIndex = selected ? 0 : -1
    const title = percent(at)
    if (label.textContent !== title) label.textContent = title
    draw(samples)
  })
}

export function filmstrip(m) {
  const list = div('cycle-list')
  const count = frameData(m).length
  const long = dense(m)
  const size = long ? 7 : count
  const start = () => (long ? windowStart(current(m), count, size) : 0)
  const cells = Array.from({ length: size }, (_, i) => thumbnail(m, () => start() + i, list))
  list.append(...cells)
  list.addEventListener('keydown', (e) => {
    const i = current(m)
    const last = count - 1
    const next = {
      ArrowLeft: Math.max(0, i - 1),
      ArrowRight: Math.min(last, i + 1),
      PageUp: Math.max(0, i - size),
      PageDown: Math.min(last, i + size),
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
    cells[next - start()].focus()
  })
  const plus = short('Add frame at Position', '+ Frame', () => add(m))
  plus.classList.toggle('insert-between', !!betweenFrames(m))
  live(plus, (el) => {
    const spot = insertion(m)
    el.disabled = spot < 0
    const text = el.disabled ? 'No room for a new frame' : 'Add frame at ' + percent(spot)
    if (el.title !== text) mark(el, text)
  })
  const addLine = short('Duplicate selected row', '+ Row', () => addRow(m))
  live(addLine, (el) => {
    el.disabled = rowSpace(grid(m), currentRow(m)) < 0
  })
  const file = short('Load WAV as wavetable', 'WAV…', () => loadTable(m))
  const nav = positionRail(m, false)
  if (betweenFrames(m)) {
    const cursor = live(span('transition-mark'), (node) => point(node, betweenFrames(m).at))
    nav.append(cursor)
  }
  const step = (name, glyph, delta) =>
    live(
      icon(name, glyph, () => select(m, current(m) + delta)),
      (el) => {
        el.disabled = current(m) + delta < 0 || current(m) + delta >= count
      }
    )
  const strip = long
    ? div(
        'cycle-selector many',
        nav,
        row('cycle-zoom', step('Previous frame', 'prev', -1), list, step('Next frame', 'next', 1))
      )
    : div('cycle-selector', list, nav)
  audioDrop(strip, (file) => loadTable(m, file))
  return row('table-navigator', rowPanel(m), strip, div('table-add', file, plus, addLine))
}
