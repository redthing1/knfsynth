import { grainRead, orbitRead } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { row, span, cmd, icon } from '../fabric/elements.js'
import { ms } from '../fabric/parameter.js'
import { canvas, wavePath } from '../fabric/plot.js'
import { symbol } from '../fabric/symbols.js'
import { media, sampleExtent } from '../model/material.js'
import { clamp } from '../model/patch.js'
import { val, param, part, editor } from '../workspace/context.js'
import { drag, pair, plotField } from '../workspace/controls.js'
import { live, motion, triggerAge } from '../workspace/live.js'
import { audioDrop, openAudio } from '../workspace/audio_file.js'
import { say } from '../workspace/messages.js'
import { orbitDisplay } from './orbit.js'

const { frames, rows } = media
const current = (m) => val(m, 'asset').id
const granular = (m) => val(m, 'clock') === grainRead
const orbit = (m) => val(m, 'clock') === orbitRead

export function sampleDials(m, big) {
  if (orbit(m)) return big ? ['seek', 'orbitSpan', 'start', 'end'] : ['seek', 'orbitSpan']
  if (!granular(m)) return ['start', 'end', 'fade']
  const keys = ['seek', 'size', 'speed', 'spray']
  if (big) keys.push('density', 'spread')
  return keys
}

export function sampleFields(m, big) {
  const tuning = [pair(m, 'pitch', 'Tune', true), pair(m, 'track')]
  if (big) tuning.splice(1, 0, pair(m, 'cents'), pair(m, 'root', 'Root', true))
  else if (granular(m)) tuning.push(pair(m, 'density'))
  return tuning
}

function change(m, id) {
  if (id === current(m)) return
  const s = editor.session
  try {
    s.edit('Change recording', () => s.reshape(m, (asset) => (asset.id = id)))
  } catch (e) {
    say('Sample · ' + e.message)
  }
}
function read(m, file) {
  return openAudio(m, file, ({ data, title }) => change(m, media.fromBuffer(data, title)))
}

const outlines = new WeakMap()
function outline(frame) {
  if (outlines.has(frame)) return outlines.get(frame)
  const path = wavePath(frame.samples)
  outlines.set(frame, path)
  return path
}

function grainDisplay(m, plot) {
  const home = plot.handle('Position')
  const region = plot.trace('grain-region')
  const grains = plot.trace('grains')
  motion(plot, (info) => {
    const reading = info.grains?.[m.id]
    let marks = ''
    if (reading && triggerAge(info, part(m.id)) >= 0) {
      for (let i = 0; i < reading.length; i += 2) {
        const height = 44 * Math.sin(Math.PI * reading[i + 1])
        marks += 'M' + 360 * reading[i] + ' ' + (50 - height) + 'v' + 2 * height
      }
    }
    grains(marks)
  })
  return (a, b, duration) => {
    const at = a + (b - a) * val(m, 'seek') * 0.01
    home(at, 0.5)
    const size = val(m, 'size')
    const radius = (0.5 * size * 2 ** ((val(m, 'pitch') + val(m, 'cents') * 0.01) / 12)) / duration
    const x = (p) => 360 * clamp(p, Math.min(a, b), Math.max(a, b))
    region('M' + x(at - radius) + ' 0H' + x(at + radius) + 'V100H' + x(at - radius) + 'Z')
    plot.text(ms(size))
  }
}

function waveform(m) {
  const grains = granular(m)
  const pitched = orbit(m)
  const scan = grains || pitched
  const size = pitched ? 'orbitSpan' : 'size'
  const plot = scan
    ? canvas('Position ↔ · ' + param(m, size).name + ' ↕', 'recording granular')
    : canvas('Drag the cut · Cross the ends to reverse', 'recording')
  const wave = plot.trace('take-wave'),
    mask = plot.trace('take-mask'),
    line = plot.trace('main-line')
  const start = plot.handle('Start'),
    end = plot.handle('End')
  const show = grains && grainDisplay(m, plot)
  let prev
  live(plot, () => {
    const frame = frames.get(current(m))
    if (frame !== prev) {
      wave(outline(frame))
      prev = frame
    }
    const a = val(m, 'start') * 0.01,
      b = val(m, 'end') * 0.01
    start(a, 0.18)
    end(b, 0.82)
    const lo = Math.min(a, b) * 360,
      hi = Math.max(a, b) * 360
    mask('M0 0H' + lo + 'V100H0ZM360 0H' + hi + 'V100H360Z')
    line('M' + 360 * a + ' 0V100M' + 360 * b + ' 0V100')
    const duration = sampleExtent(frame)
    if (show) show(a, b, duration)
    else if (!pitched) plot.text((a > b ? '← ' : '') + ms(Math.abs(a - b) * duration))
  })
  if (!pitched) {
    const now = plot.handle('Position', 'locator')
    now(-1, 0)
    motion(plot, (info) => {
      const t = triggerAge(info, part(m.id))
      now(t < 0 ? -1 : (info.cursor?.[m.id] ?? -1), 0)
    })
  }
  function locate(q) {
    const a = val(m, 'start'),
      b = val(m, 'end')
    const x = q.x * 100,
      da = Math.abs(x - a),
      db = Math.abs(x - b)
    const inner = Math.min(da, db) * q.w > 1100 && (a - x) * (b - x) < 0
    if (scan && inner) {
      const at = a + (b - a) * val(m, 'seek') * 0.01
      const origin = q.ev?.shiftKey || Math.abs(x - at) * q.w < 700 ? at : x
      return { a, b, key: 'seek', origin, size: param(m, size).fraction() }
    }
    const key = Math.abs(da - db) < 0.1 ? (q.y > 0.5 ? 'end' : 'start') : da < db ? 'start' : 'end'
    return { a, b, inner, key }
  }
  plotField(plot, m, (q) => {
    const edge = locate(q)
    return edge.inner ? null : edge.key
  })
  drag(plot, scan ? (grains ? 'Grains' : 'Orbit') : 'Sample boundaries', locate, (q, state) => {
    const { a, b, inner, key } = state
    if (key === 'seek') {
      const x = Math.abs(q.dx * q.w)
      const y = Math.abs(q.dy * q.h)
      if (!state.axis && Math.max(x, y) < 3 && q.ev.type !== 'pointerup') return
      state.axis ??= y > x ? 'size' : 'seek'
      if (state.axis === 'size') {
        const delta = (q.travel('y').dy * q.h) / Math.max(pitched ? 144 : 80, q.h)
        editor.session.update(m, size, param(m, size).at(state.size - delta))
      } else {
        const x = state.origin + q.travel('x').dx * 100
        editor.session.update(m, 'seek', (100 * (x - a)) / (b - a))
      }
      return
    }
    const d = q.travel('x').dx * 100
    if (!inner) editor.session.update(m, key, (key === 'start' ? a : b) + d)
    else {
      const offset = clamp(d, -Math.min(a, b), 100 - Math.max(a, b))
      editor.session.update(m, 'start', a + offset)
      editor.session.update(m, 'end', b + offset)
    }
  })
  const display = pitched ? orbitDisplay(m, plot) : plot
  audioDrop(display, (file) => read(m, file))
  return display
}

function takeChooser(m, big) {
  const chooseFile = cmd('Open audio…', () => read(m), 'folder')
  const select = menu(
    'Replace recording',
    () => {
      const recordings = Array.from(rows.values())
      const counts = new Map()
      for (const { name } of recordings) counts.set(name, (counts.get(name) ?? 0) + 1)
      return [
        chooseFile,
        ...recordings.map(({ id, name }) => {
          const label = counts.get(name) > 1 ? name + ' · ' + id : name
          return cmd(label, () => change(m, id), current(m) === id ? 'check' : '')
        })
      ]
    },
    '…',
    'key recording-select'
  )
  live(select, (n) => {
    const { name } = rows.get(current(m))
    n.replaceChildren(span('', name), symbol('down'))
    n.title = name + ' · Replace recording'
    n.classList.toggle('own', editor.session.has(m, 'asset'))
  })
  const flip = icon('Reverse the cut', 'flip', () => {
    const a = val(m, 'start'),
      b = val(m, 'end')
    editor.session.begin('Reverse')
    editor.session.update(m, 'end', a)
    editor.session.update(m, 'start', b)
    editor.session.finish()
  })
  const edges = granular(m) && big ? ['start', 'end', 'fade'].map((k) => pair(m, k)) : []
  return row('take-picker', select, ...edges, flip)
}

export { waveform as recording, takeChooser }
