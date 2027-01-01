import { math } from '../../../host/wasm/module.js'
import { tableModes, stackControls } from '../../../knf/patch/catalog.js'
import { menu } from '../../fabric/controls.js'
import { div, span, row, cmd, short, pressed, icon } from '../../fabric/elements.js'
import { canvas } from '../../fabric/plot.js'
import { symbol } from '../../fabric/symbols.js'
import { clamp } from '../../model/patch.js'
import { frameCount } from '../../../knf/patch/cycles.js'
import { moveFrame, frameAt } from '../../model/wavetable.js'
import { val, signal, editor, sounding } from '../../workspace/context.js'
import { axisTargets, drag, plotField, segments } from '../../workspace/controls.js'
import { live, activePlot } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { drawingNumber } from '../drawing.js'
import { grid, current, currentRow, chooseRow, select, removeRow } from './actions.js'

const modes = Object.keys(tableModes)
const hints = {
  linear: 'Fade between the original waves',
  step: 'Switch at the halfway point',
  spectral: 'Move the level and phase of each harmonic',
  aligned: 'Align harmonic phases before fading'
}

export function blendControl(m, compact = false) {
  const name = 'Blend between frames'
  const choose = (blend) => {
    if (grid(m).blend !== blend)
      editor.session.reshape(m, (table) => {
        table.blend = blend
      })
  }
  if (compact) {
    const label = live(span(), (el) => {
      el.textContent = tableModes[grid(m).blend]
    })
    const options = () =>
      modes.map((mode) => ({
        ...cmd(tableModes[mode], () => choose(mode)),
        current: mode === grid(m).blend,
        help: hints[mode]
      }))
    const btn = menu(name, options, label, 'key wave-blend')
    btn.append(symbol('down'))
    return btn
  }
  const list = segments(name, Object.values(tableModes), tableModes[grid(m).blend], (_, i) =>
    choose(modes[i])
  )
  list.classList.add('blend-list')
  for (const [i, btn] of Array.from(list.querySelectorAll('[role=radio]')).entries())
    btn.title = hints[modes[i]]
  return live(list, (n) => n.parameter.set(modes.indexOf(grid(m).blend), true))
}

export function frameAnchors(m, plot, compact) {
  const table = grid(m)
  const many =
    frameCount(table) > 32 || table.rows.length > 5 || table.rows.some((r) => r.frames.length > 14)
  const guides = plot.trace('row-guides')
  const dots = many
    ? null
    : table.rows.map(({ frames }, r) =>
        frames.map((_, i) => {
          const dot = compact
            ? span('scan-anchor')
            : short(
                'Edit row ' + (r + 1) + ' frame ' + (i + 1),
                '',
                () => select(m, i, r),
                'scan-anchor'
              )
          plot.append(dot)
          return dot
        })
      )
  const points = many && plot.trace('scan-matrix')
  const ring = many && !compact && plot.handle('', 'scan-selection')
  const rail = ring && plot.trace('scan-selection-row')
  const paint = () => {
    const { rows } = grid(m)
    const selected = currentRow(m)
    const y = (r) => (rows.length > 1 ? 1 - r.at : 0.5)
    guides(rows.length > 9 ? '' : rows.map((r) => 'M0 ' + 100 * y(r) + 'H360').join(''))
    if (points) {
      points(
        rows
          .map((r) => r.frames.map((p) => 'M' + 360 * p.at + ' ' + 100 * y(r) + 'h.1').join(''))
          .join('')
      )
      if (ring) {
        const row = rows[selected]
        ring(row.frames[current(m)].at, y(row))
        rail('M0 ' + 100 * y(row) + 'H360')
      }
      return
    }
    for (const [r, row] of rows.entries()) {
      for (const [i, frame] of row.frames.entries()) {
        const anchor = dots[r][i]
        anchor.style.left = frame.at * 100 + '%'
        anchor.style.top = y(row) * 100 + '%'
        if (!compact) pressed(anchor, selected === r && i === current(m))
      }
    }
  }
  return { paint, follow: many && !compact }
}

// the frame we are drawing can sit anywhere. the playhead shows the
// actual interpolated sound and can move without changing the selection.
export function scanMap(m, view = 'frames') {
  const compact = view !== 'frames'
  const spread = view === 'unison'
  const multi = grid(m).rows.length > 1
  const hint = spread ? 'Spread voices across waves' : 'Wave ↔ · Row ↕'
  const plot = canvas(hint, 'scan-map')
  const anchors = frameAnchors(m, plot, compact)
  const path = plot.trace('scan-guides')
  const playhead = plot.handle('', 'scan-centre')
  const voices = []
  const spreadLine = spread && plot.trace('spread-guide')
  let playing
  const paint = (info) => {
    const controls = info?.controls
    const x = sounding(m, 'seek', info),
      y = multi ? sounding(m, 'row', info) : 50
    const dx = signal(m, 'spreadX', controls),
      dy = multi ? signal(m, 'spreadY', controls) : 0
    playhead(x * 0.01, 1 - y * 0.01)
    path('M' + 3.6 * x + ' 0V100M0 ' + (100 - y) + 'H360')
    const place = (lane) => [clamp((x + lane * dx) * 0.01), 1 - clamp((y + lane * dy) * 0.01)]
    let count = 0
    if (spread) playing = { x, y, dx, dy, lanes: [] }
    if ((dx || dy) && signal(m, 'unison', controls) > 1) {
      const settings = { kind: m.kind }
      for (const key of Object.keys(stackControls)) settings[key] = signal(m, key, controls)
      for (const { lane, weight } of math.unison(settings)) {
        if (!lane) continue
        const point = (voices[count] ??= plot.handle('', 'scan-voice'))
        point.element.style.setProperty('--voice-weight', weight)
        const [left, top] = place(lane)
        point(left, top)
        if (spread) playing.lanes.push({ lane, left, top })
        count++
      }
    }
    if (spread) {
      const point = ([x, y]) => 360 * x + ' ' + 100 * y
      spreadLine(count ? 'M' + [-1, 0, 1].map(place).map(point).join('L') : '')
    }
    for (; count < voices.length; count++) voices[count](-1, 0)
  }

  live(plot, () => {
    anchors.paint()
    paint()
  })
  activePlot(plot, m, paint)
  if (spread) {
    if (multi) axisTargets(plot, m, 'spreadX', 'spreadY')
    else plotField(plot, m, () => 'spreadX')
    return spreadGesture(m, plot, multi, () => playing)
  }
  if (multi) axisTargets(plot, m, 'seek', 'row')
  else plotField(plot, m, () => 'seek')
  if (anchors.follow) plot.title += ' · Shift to select'
  drag(
    plot,
    'Scan wavetable',
    (p) => !p.ev.target.closest('button') && { editOnly: anchors.follow && p.ev.shiftKey },
    (p, gesture) => {
      if (gesture.editOnly) gesture.point = frameAt(grid(m), null, p.x, 1 - p.y)
      if (!gesture.editOnly) {
        editor.session.update(m, 'seek', 100 * p.x)
        editor.session.update(m, 'row', 100 * (1 - p.y))
      }
      if (gesture.point) read('Row ' + (gesture.point.row + 1), 'Frame ' + (gesture.point.i + 1))
      else
        read(
          'Position ' + (p.x * 100).toFixed(1) + '%',
          'Row ' + ((1 - p.y) * 100).toFixed(1) + '%'
        )
    },
    (cancel, { point }) => {
      if (!cancel && point) select(m, point.i, point.row)
    }
  )
  return plot
}

function spreadGesture(m, plot, multi, now) {
  return drag(
    plot,
    'Spread waves',
    (p) => {
      const { x, y, dx, dy, lanes } = now()
      let nearest,
        distance = 8
      for (const { lane, left, top } of lanes) {
        const d = Math.hypot((p.x - left) * p.w, (p.y - top) * p.h)
        if (d < distance) {
          distance = d
          nearest = lane
        }
      }
      const X = val(m, 'spreadX'),
        Y = val(m, 'spreadY')
      if (nearest) return { relative: true, lane: nearest, X, Y }
      // place the nearer tip. account for the modulation already in view.
      const sign = Math.sign((100 * p.x - x) * dx + (100 * (1 - p.y) - y) * dy) || 1
      return { x, y, lane: sign, X: X - dx, Y: Y - dy }
    },
    (q, { relative, x, y, lane, X, Y }) => {
      const { dx, dy, stepX, stepY } = q.travel(multi ? undefined : 'x')
      if (relative && !stepX && !stepY) return
      const s = editor.session
      if (val(m, 'unison') === 1) s.update(m, 'unison', 3)
      const horizontal = relative ? dx * 100 : q.x * 100 - x
      const vertical = relative ? -dy * 100 : (1 - q.y) * 100 - y
      const place = (key, pos) => s.update(m, key, Math.round(10 * clamp(pos, -100, 100)) / 10)
      place('spreadX', X + horizontal / lane)
      if (multi) place('spreadY', Y + vertical / lane)
      read(
        'Spread X ' + val(m, 'spreadX') + '%',
        multi ? 'Spread Y ' + val(m, 'spreadY') + '%' : ''
      )
    }
  )
}

export function rowPanel(m) {
  const rows = grid(m).rows
  const index = currentRow(m)
  if (rows.length === 1) return null
  const options = () => [
    ...grid(m).rows.map((r, i) => ({
      ...cmd('Row ' + (i + 1), () => chooseRow(m, i)),
      hint: +(r.at * 100).toFixed(2) + '%',
      current: i === currentRow(m)
    })),
    cmd('Remove row', () => removeRow(m))
  ]
  const label = menu('Choose row', options, 'Row ' + (index + 1), 'key row-name')
  label.append(symbol('down'))
  const position = drawingNumber(
    m,
    { name: 'Row position', min: 0, max: 100, unit: '%', digits: 2 },
    () => grid(m).rows[index].at * 100,
    (table, v) => moveFrame(table.rows, index, v * 0.01)
  )
  return div(
    'table-rows',
    row(
      'row-controls',
      label,
      position,
      icon('Remove selected row', 'minus', () => removeRow(m))
    ),
    scanMap(m)
  )
}
