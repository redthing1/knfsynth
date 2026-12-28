import { math } from '../../../host/wasm/module.js'
import { followScan, groupPath } from '../../../knf/patch/catalog.js'
import { div, row, span, short } from '../../fabric/elements.js'
import { canvas } from '../../fabric/plot.js'
import { mainPath, copyPath, copyScan } from '../../model/scans.js'
import { frameAt } from '../../model/wavetable.js'
import { editor, param, signal, tableGroupName, val } from '../../workspace/context.js'
import { drag, choice, number, toggle, segments } from '../../workspace/controls.js'
import { activePlot, live } from '../../workspace/live.js'
import { tap } from '../../workspace/listening.js'
import { read } from '../../workspace/readout.js'
import { beatMenu } from '../beats.js'
import { grid } from './actions.js'
import { frameAnchors } from './scan.js'
import { travelField } from './spectrum.js'

function path(keys) {
  const start = [keys.seek, keys.row]
  const end = [keys.end, keys.endRow]
  return {
    ...keys,
    start,
    end,
    from: (m) => (val(m, keys.reverse) ? end : start),
    to: (m) => (val(m, keys.reverse) ? start : end)
  }
}
const main = path(mainPath)
const band = path(groupPath)
const following = (m) => val(m, groupPath.clock) === followScan
const visiblePath = (m, fields) => (fields === band && following(m) ? main : fields)
const separate = (m) => grid(m).group && !following(m)
const segment = ([x, y], [u, v]) => 'M' + 360 * x + ' ' + 100 * y + 'L' + 360 * u + ' ' + 100 * v
const multi = (m) => grid(m).rows.length > 1
const point = (m, [x, y], controls) => [
  signal(m, x, controls) * 0.01,
  multi(m) ? 1 - signal(m, y, controls) * 0.01 : 0.5
]

function place(m, keys, p) {
  const table = grid(m)
  let x = p.x,
    y = 1 - p.y
  if (p.ev.shiftKey) {
    const { i, row } = frameAt(table, null, x, y)
    x = table.rows[row].frames[i].at
    y = table.rows[row].at
  }
  editor.session.update(m, keys[0], x * 100)
  if (multi(m)) editor.session.update(m, keys[1], y * 100)
}

function gesture(m, plot, fields) {
  const { start, end, from, to, clock } = fields
  return drag(
    plot,
    'Draw scan',
    (p) => {
      const distance = ([x, y]) => Math.hypot((x - p.x) * p.w, multi(m) ? (y - p.y) * p.h : 0)
      const current = visiblePath(m, fields)
      const a = distance(point(m, current.start))
      const b = distance(point(m, current.end))
      const handle = Math.min(a, b) < 10 ? (a < b ? start : end) : null
      return { handle, origin: p }
    },
    (p, stroke) => {
      const { handle, origin } = stroke
      const distance = Math.hypot(p.dx * p.w, p.dy * p.h)
      if (handle && !distance && !p.ev.shiftKey) return
      if (fields === band && following(m)) copyPath(editor.session, m)
      if (!handle && distance > 4 && !stroke.drawn) {
        place(m, from(m), origin)
        stroke.drawn = true
      }
      const keys = handle || to(m)
      place(m, keys, p)
      if (keys === to(m) && val(m, clock) === 3) editor.session.update(m, clock, 0)
      const percent = (k) => +val(m, k).toFixed(1) + '%'
      read(
        keys === from(m) ? 'Start' : 'End',
        percent(keys[0]) + (multi(m) ? ' · Row ' + percent(keys[1]) : '')
      )
    }
  )
}

function map(m, fields) {
  const other = fields === main ? band : main
  const name = 'Drag between waves to scan · drag either end to move it · Shift snaps to waves'
  const legend = multi(m)
    ? 'Brighter cells have stronger upper harmonics'
    : 'Higher harmonics above'
  const plot = canvas(name + ' · ' + legend, 'scan-map travel-map')
  const field = travelField(plot, multi(m))
  const anchors = frameAnchors(m, plot, true)
  const guide = plot.trace('travel-guide')
  const ghost = plot.handle('', 'scan-centre guide-head')
  const line = plot.trace('travel-line')
  const active = plot.trace('travel-active')
  const first = plot.handle('', 'travel-start')
  const last = plot.handle('', 'travel-end')
  const mark = Array.from({ length: 7 }, () => plot.handle('', 'travel-mark'))
  const head = plot.handle('', 'scan-centre')
  const home = plot.handle('', 'scan-centre')
  head(-1, 0)
  home(-1, 0)
  ghost(-1, 0)
  let path

  live(plot, () => {
    field(grid(m).rows)
    anchors.paint()
    const shown = visiblePath(m, fields)
    const [x, y] = point(m, shown.from(m))
    const [u, v] = point(m, shown.to(m))
    guide(
      separate(m) && val(m, other.clock) !== 3
        ? segment(point(m, other.from(m)), point(m, other.to(m)))
        : ''
    )
    if (separate(m)) ghost(...point(m, other.from(m)))
    else ghost(-1, 0)
    first(x, y)
    last(u, v)
    plot.classList.toggle('manual', val(m, shown.clock) === 3)
    path = segment([x, y], [u, v])
    line(path)
    const curve = val(m, shown.curve)
    mark.forEach((dot, i) => {
      const t = math.response({ curve }, (i + 1) / (mark.length + 1))
      dot(x + (u - x) * t, y + (v - y) * t)
    })
  })
  activePlot(plot, m, (info) => {
    const scan = info?.scan?.[m.id]
    const position = (keys) =>
      scan?.[keys.seek] == null
        ? point(m, keys.start, info?.controls)
        : [scan[keys.seek] * 0.01, multi(m) ? 1 - scan[keys.row] * 0.01 : 0.5]
    if (separate(m)) ghost(...position(other))
    const shown = visiblePath(m, fields)
    if (!info) {
      active('')
      head(-1, 0)
      home(-1, 0)
      return
    }
    const origin = point(m, shown.from(m), info.controls)
    const playing = segment(origin, point(m, shown.to(m), info.controls))
    active(playing === path || val(m, shown.clock) === 3 ? '' : playing)
    head(...position(shown))
    const fade = scan?.[shown === main ? 'home' : 'groupHome'] || 0
    head.element.style.opacity = 1 - fade
    if (fade) {
      home(...origin)
      home.element.style.opacity = fade
    } else home(-1, 0)
  })
  return gesture(m, plot, fields)
}

function coordinates(m, label, keys, linked) {
  const value = (key) =>
    linked
      ? live(span('kf-number'), (el) => {
          const text = param(m, key).format()
          if (el.textContent !== text) el.textContent = text
        })
      : number(m, key)
  return row('travel-pair', span('pair-name', label), value(keys[0]), multi(m) && value(keys[1]))
}

function chooseHead(m, group, select) {
  if (!grid(m).group && !group) return
  const name = tableGroupName(m, true)
  const items = [
    { name: 'Edit main scan', text: 'All' },
    { name: 'Edit scan for ' + name, text: name }
  ]
  const tabs = segments('Scan range', items, items[+group].name, (_, i) => {
    select(!!i)
    tabs.parameter.set(+group, true)
  })
  const rest = tabs.firstElementChild
  return live(div('scan-select', tabs, grid(m).group && tap(m, 'tableGroup')), () => {
    const label = separate(m) ? 'Rest' : 'All'
    if (rest.textContent !== label) rest.textContent = label
  })
}

function coordinatesFor(m, fields, linked = false) {
  const { start, end, reverse } = fields
  const a = coordinates(m, 'Start', start, linked)
  const b = coordinates(m, 'End', end, linked)
  const ends = live(div('travel-ends', a, b), (el) => {
    const back = !!val(m, reverse)
    el.classList.toggle('reversed', back)
    a.firstChild.textContent = back ? 'End' : 'Start'
    b.firstChild.textContent = back ? 'Start' : 'End'
  })
  if (linked) {
    ends.inert = true
    ends.classList.add('inherited-path')
  }
  return ends
}

export function travel(m, group, select) {
  const fields = group ? band : main
  const { reverse, clock } = fields
  const flip = toggle(m, reverse, { text: 'Reverse' })
  const selector = chooseHead(m, group, select)
  const action = group && copyScan(editor.session, m)
  const copy =
    group &&
    short(
      'Copy main scan settings to ' + tableGroupName(m, true),
      'Copy main scan',
      action.apply,
      'key copy-path'
    )
  if (action?.assignments) copy.title += ' · Include ' + action.assignments + ' assignments'
  const modes = choice(m, clock, { group: true })
  modes.classList.add('travel-modes')
  const units = row('travel-units', flip, beatMenu(m, undefined, group ? groupPath : mainPath))
  const panel = row(
    'module-content travel-content' +
      (selector ? ' has-group' : '') +
      (group ? ' group-motion' : ''),
    row(
      'travel-panel',
      selector,
      map(m, fields),
      div(
        'parameters',
        multi(m) && row('travel-labels', span('', 'Position'), span('', 'Row')),
        coordinatesFor(m, fields),
        group && coordinatesFor(m, main, true)
      )
    ),
    row('travel-options', modes, copy, units)
  )
  return group ? live(panel, (el) => el.classList.toggle('following', following(m))) : panel
}
