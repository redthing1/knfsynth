import { math } from '../../host/wasm/module.js'
import { limits, bandEdges } from '../../knf/patch/catalog.js'
import { nearestFrame } from '../../knf/patch/frames.js'
import { div, row, span, gap, icon, mark, short, glyph } from '../fabric/elements.js'
import { openMenu } from '../fabric/menu.js'
import { ms, freq, fmt } from '../fabric/parameter.js'
import { canvas, svg, fill, curve } from '../fabric/plot.js'
import { bank, fieldBands } from '../model/bank.js'
import { clamp } from '../model/patch.js'
import { scaledTime } from '../model/timing.js'
import { val, editor, tempo } from '../workspace/context.js'
import { pair, drag } from '../workspace/controls.js'
import { activePlot, live, refresh, timed } from '../workspace/live.js'
import { say } from '../workspace/messages.js'
import { read } from '../workspace/readout.js'
import { groupCursor } from './partials/playback.js'

let serial = 0
const frames = (m) => (m.kind === 'bank' ? val(m, 'partials').points : val(m, 'points'))
// Manual scan is indexed directly by position. Its frames have no
// physical duration until the user chooses a playback clock again.
const manual = (m) => val(m, 'clock') === 3
const stamp = (m, at) =>
  manual(m)
    ? fmt(at * 100) + ' %'
    : ms(at * val(m, 'time') * scaledTime(editor.session, m, 'time', tempo()))
function scanDials(m, big = true) {
  if (frames(m).length < 2) return []
  if (manual(m)) return ['seek']
  if (!big) return ['time']
  return m.kind === 'bank' ? ['time', 'seek', 'follow'] : ['time', 'seek']
}

const fieldKey = (m) => editor.session.frameKey(m, 'field')
const selected = (m) => {
  const n = frames(m).length
  return Math.min(
    n - 1,
    editor.view.frames[fieldKey(m)] ?? (m.kind === 'bank' ? Math.floor(n * 0.21) : 1)
  )
}

const minimum = (m) => (m.kind === 'bank' ? 1 : 2)
const select = (m, index) => {
  editor.view.frames[fieldKey(m)] = index
  refresh()
}

const nearest = (m, x) => nearestFrame(frames(m), x)

function add(m, position) {
  const a = frames(m)
  if (a.length >= limits.frames) return say('At the frame limit')
  const index = selected(m)
  let i = Math.max(0, Math.min(index, a.length - 2))
  const at = position ?? (a[i].at + (a[i + 1]?.at ?? 1)) * 0.5
  if (position != null) i = a.findLastIndex((f) => f.at < position)
  if (a.length > 1 && Math.abs(a[nearest(m, at)].at - at) < 0.003) {
    say('Choose a wider interval for a new frame')
    return
  }
  select(m, i + 1)
  editor.session.edit('Insert frame', () =>
    editor.session.reshape(m, (data) => {
      if (m.kind === 'bank') bank.insert(data.points, i, at)
      else data.splice(i + 1, 0, { at, bands: fieldBands(data, at) })
    })
  )
}

function remove(m) {
  if (frames(m).length <= minimum(m)) return
  const i = selected(m)
  select(m, Math.max(0, i - 1))
  editor.session.edit('Remove frame', () =>
    editor.session.reshape(m, (data) => {
      const a = m.kind === 'bank' ? data.points : data
      a.splice(i, 1)
      if (a.length === 1) a[0].at = 0
    })
  )
}

// moving a finger over the map should leave the spectral drawing intact.
// keep frame editing on the tabs along the top in manual mode.
function scrubArea(map, m) {
  const strip = mark(div('field-scrub'), 'Drag to scan')
  const cursor = span('locator')
  strip.append(cursor)
  map.append(strip)
  map.classList.add('manual')

  drag(
    strip,
    'Scan ' + m.name,
    (q) => (q.ev.shiftKey ? val(m, 'seek') : q.x * 100),
    (q, start) => {
      const value = start + q.travel('x').dx * 100
      editor.session.update(m, 'seek', value)
      read('Position', fmt(val(m, 'seek')) + ' %')
    }
  )
  live(strip, () => {
    cursor.style.left = val(m, 'seek') + '%'
  })
}

function relief(map, m) {
  const trace = map.trace('relief')
  let previous = ''
  return () => {
    const seed = val(m, 'seed')
    const amount = val(m, 'ridges')
    // use a single one-second pass as the scale for a freehand gesture.
    const time = manual(m) ? 1000 : val(m, 'time') * scaledTime(editor.session, m, 'time', tempo())
    const rate = editor.audio?.sampleRate || 48000
    const id = [seed, amount, time, rate].join('/')
    if (id === previous) return
    previous = id
    if (!amount) return trace('')
    const profile = math.fieldRelief(seed, amount, time, rate)
    const last = profile.length - 1
    const height = 0.13 * Math.min(1, amount / 20)
    trace(fill(curve(last, (x) => 1 - height * profile[Math.round(x * last)])))
  }
}

function timeMap(m) {
  const map = canvas(
    (manual(m) ? 'Position' : 'Time') + ' → · Pitch ↑',
    'field-time'
  )
  const id = 'field' + serial++ + '-'
  const defs = svg('defs')
  map.svg.append(defs)
  const isBank = m.kind === 'bank'
  const size = isBank ? frames(m)[0].levels.length : bandEdges.length - 1
  const num = Math.min(36, size)
  const grid = Array.from({ length: num }, (_, i) => [
    Math.floor((i * size) / num),
    Math.floor(((i + 1) * size) / num)
  ])
  const rows = Array.from({ length: num }, (_, i) => {
    const gradient = svg('linearGradient', { id: id + i })
    defs.append(gradient)
    const cells = frames(m).map(() => {
      const stop = svg('stop', { 'stop-color': 'currentColor' })
      gradient.append(stop)
      return stop
    })
    const h = 100 / num
    map.svg.append(
      svg('rect', {
        x: 0,
        y: (num - 1 - i) * h,
        width: 360,
        height: h * 0.99,
        fill: 'url(#' + id + i + ')'
      })
    )
    return cells
  })
  const texture = !isBank && relief(map, m)
  const markers = frames(m).map((_, i) => map.handle(String(i + 1), 'frame-handle'))
  const now = map.handle('Playing', 'locator')
  now(-1, 0)
  const group = isBank && groupCursor(map, m)
  let latest
  activePlot(map, m, (info) => {
    now(info?.cursor?.[m.id] ?? -1, 0)
    latest = info
    if (group) group(info)
  })
  if (manual(m)) scrubArea(map, m)
  timed(map, () => {
    if (texture) texture()
    if (group) group(latest)
    const index = selected(m)
    const points = map.querySelectorAll('.frame-handle')
    frames(m).forEach((point, j) => {
      for (let k = 0; k < num; k++) {
        const cell = rows[k][j]
        cell.setAttribute('offset', point.at)
        let level
        if (isBank) {
          let peak = 0
          for (let j = grid[k][0]; j < grid[k][1]; j++) peak = Math.max(peak, point.levels[j])
          level = peak ** 0.33
        } else level = Math.sqrt(point.bands[k])
        cell.setAttribute('stop-opacity', 0.045 + level * 0.78)
      }
      markers[j](point.at, 0)
      points[j].classList.toggle('chosen', j === index)
    })
  })
  drag(
    map,
    'Move spectral frame',
    (q) => {
      const i = nearest(m, q.x)
      select(m, i)
      if (frames(m).length === 1) return false
      return { i, start: frames(m)[i].at }
    },
    (q, { i, start }) => {
      const { stepX, dx } = q.travel('x')
      if (!stepX) return
      editor.session.reshape(m, (data) => {
        const a = isBank ? data.points : data
        const min = i ? a[i - 1].at + 0.003 : 0,
          max = i < a.length - 1 ? a[i + 1].at - 0.003 : 1
        a[i].at = clamp(start + dx, min, max)
        read('Frame ' + (i + 1), stamp(m, a[i].at))
      })
    }
  )
  return map
}

function spectrum(m) {
  const field = canvas('Draw from bass to treble', 'field-spectrum')
  const n = bandEdges.length - 1
  const columns = Array.from({ length: n }, (_, i) => {
    const bar = svg('rect', { x: ((i + 0.1) * 360) / n, width: (0.8 * 360) / n, class: 'column' })
    field.svg.append(bar)
    return bar
  })
  live(field, () => {
    const point = frames(m)[selected(m)]
    columns.forEach((col, i) => {
      const height = 1 + 92 * point.bands[i]
      col.setAttribute('y', 97 - height)
      col.setAttribute('height', height)
    })
  })
  drag(
    field,
    'Draw noise bands',
    () => ({ i: -1, y: 0 }),
    (q, prev) => {
      const i = Math.min(n - 1, Math.floor(q.x * n)),
        y = clamp((0.96 - q.y) / 0.92)
      editor.session.reshape(m, (points) => {
        const levels = points[selected(m)].bands
        for (let j = prev.i < 0 ? i : prev.i; j !== i; j += Math.sign(i - prev.i))
          levels[j] = clamp(prev.y + ((y - prev.y) * (j - prev.i)) / (i - prev.i))
        levels[i] = y
      })
      prev.i = i
      prev.y = y
      read(freq(bandEdges[i]) + ' – ' + freq(bandEdges[i + 1]), fmt(100 * y) + ' %')
    }
  )
  return field
}

// Several attacks may fall within one fingertip on the time map.
function frameMenu(m) {
  const label = span('')
  const button = short(
    'Select frame',
    label,
    () => {
      const items = frames(m).map(({ at }, i) => ({ name: 'Frame ' + (i + 1), hint: stamp(m, at) }))
      openMenu(button, m.name + ' · Frame', items, selected(m), (i) => select(m, i), {
        columns: items.length > 8 ? 2 : 1
      })
    },
    'key frame-time'
  )
  button.append(glyph('down'))
  button.setAttribute('aria-haspopup', 'listbox')
  button.setAttribute('aria-expanded', 'false')
  return timed(button, () => {
    const i = selected(m)
    label.textContent = stamp(m, frames(m)[i].at)
    mark(button, 'Frame ' + (i + 1) + ' · ' + label.textContent)
  })
}

function controls(m) {
  const sub = icon('Remove selected frame', 'minus', () => remove(m))
  const plus = icon('Insert an interpolated frame', 'plus', () => add(m))
  plus.disabled = frames(m).length >= limits.frames
  sub.disabled = frames(m).length <= minimum(m)
  const label = frames(m).length > 1 ? frameMenu(m) : span('frame-time', stamp(m, 0))
  return row('field-transport', sub, label, plus)
}

function display(m, big) {
  const label = live(
    span('frame-index'),
    (n) => (n.textContent = 'Frame ' + (selected(m) + 1) + ' / ' + frames(m).length)
  )
  const left = div('display', timeMap(m), row('field-foot', big && label, controls(m)))
  const right = div(
    'display',
    spectrum(m),
    row('field-foot', span('', 'Low'), gap(), big && pair(m, 'seed'), gap(), span('', 'High'))
  )
  return row('module-content fields', left, right)
}

export {
  display as fieldDisplay,
  timeMap as fieldTime,
  controls as fieldControls,
  selected as fieldIndex,
  select as selectFrame,
  nearest as frameAt,
  add as insertFrame,
  scanDials
}
