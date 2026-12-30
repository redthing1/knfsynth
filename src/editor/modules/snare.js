import { math } from '../../host/wasm/module.js'
import { effectTaps, limits } from '../../knf/patch/catalog.js'
import { div, gap, row, span } from '../fabric/elements.js'
import { fmt, freq } from '../fabric/parameter.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { levelWindow, outletMeter } from '../model/levels.js'
import { clamp } from '../model/patch.js'
import { param } from '../workspace/context.js'
import { drag, dragAxis, plotField } from '../workspace/controls.js'
import { tap } from '../workspace/listening.js'
import { listenAcross } from '../workspace/listen_path.js'
import { live, motion, plotChanges } from '../workspace/live.js'
import { read, showParam } from '../workspace/readout.js'

const range = 84
const height = (db) => clamp((12 - db) / range)
const amplitude = (level) => height(20 * Math.log10(level))

function contactHistory(g, m) {
  const input = g.trace('head-level')
  const output = g.trace('reflection-level')
  const { update, recent, seconds } = levelWindow(1.2)
  let lastHit = -Infinity
  return (info) => {
    const now = info.seconds
    const sample = info.levels?.[m.id]
    if (sample?.input > 0.00025 || sample?.output > 0.00025) lastHit = now
    // hold the end of a stroke so the player can set the gap against it.
    if (now - lastHit > 0.16 || !update(now, sample || { input: 0, output: 0 })) return

    let head = '',
      wires = '',
      last
    for (const frame of recent) {
      const x = 1 - (now - frame.time) / seconds
      if (last == null || frame.time - last > 0.1) {
        const start = plotPoint(Math.max(0, x - 0.01), 1, !head)
        head += start
        wires += start
      }
      head += plotPoint(x, amplitude(frame.input), false)
      wires += plotPoint(x, amplitude(frame.output), false)
      last = frame.time
    }
    input(head + 'V100Z')
    output(wires)
  }
}

function clearance(m) {
  const g = canvas('Head and wires · Drag the gap · M to hear the wires', 'snare-gap')
  const history = contactHistory(g, m)
  const input = tap(m, 'input')
  const wet = tap(m, 'wet')
  input.append(span('', 'In'))
  wet.append(span('', 'Wet'))
  const caption = span('reading')
  const line = g.trace()
  const thresholdMark = g.trace('wire-at')
  const tip = g.handle('Gap')
  let y
  const place = plotChanges(m, ['threshold'], ({ threshold }) => {
    y = height(threshold)
    line('M0 ' + y * 100 + 'H360')
    tip(0.94, y)
    caption.textContent = 'Gap ' + fmt(threshold) + ' dB'
  })
  motion(g, (info) => {
    place(info)
    history(info)
  })
  g.classList.add('listen-across')
  g.dataset.listen = m.id
  g.dataset.band = 'wet'
  plotField(g, m, () => 'threshold')
  const threshold = param(m, 'threshold')
  drag(
    g,
    'Wire gap',
    (p) => (p.ev.shiftKey || Math.abs(y - p.y) * p.h < 8 ? height(threshold.value) : p.y),
    (q, start) => {
      threshold.set(12 - range * (start + q.travel('y').dy))
      showParam(threshold)
    },
    () => read()
  )
  live(g, () => place())
  return {
    node: div('wire-view wire-motion', g, row('wire-keys', caption, gap(), input, wet)),
    mark(db) {
      thresholdMark(db == null ? '' : 'M0 ' + height(db) * 100 + 'H360')
    }
  }
}

function tuning(m, mark) {
  const g = canvas('Tune ↕ · Spread ↔ · Hold M to hear a wire', 'strand-bed')
  const caption = span('reading')
  const meter = outletMeter(m, limits.strands)
  const lines = Array.from({ length: limits.strands }, (_, i) => ({
    stem: g.trace('strand'),
    impact: g.trace('contact'),
    grip: g.handle('Wire ' + (i + 1), 'node tip')
  }))
  let selected = -1,
    centre
  function highlight(i) {
    selected = i
    for (const [k, wire] of lines.entries()) {
      wire.grip.element.classList.toggle('picked', k === i)
      wire.stem.element.classList.toggle('picked', k === i)
    }
    if (!centre) return
    mark(lines[i]?.threshold)
    caption.textContent =
      i < 0 ? 'Tune ' + freq(centre) : 'Wire ' + (i + 1) + ' · ' + freq(lines[i].hz)
  }

  const octaves = 4.85
  const place = plotChanges(m, ['tune', 'spread', 'threshold'], (model) => {
    const data = math.wirePositions(model)
    centre = model.tune
    for (const [i, wire] of lines.entries()) {
      const x = (i + 0.5) / lines.length
      wire.hz = data[2 * i]
      wire.threshold = data[2 * i + 1]
      const y = 1 - Math.log2(wire.hz / 76) / octaves
      const path = plotPoint(x, 0.02, true) + plotPoint(x, y, false)
      wire.stem(path)
      wire.impact(path)
      wire.grip(x, y)
    }
    highlight(selected)
  })
  motion(g, (info) => {
    place(info)
    const levels = meter(info)
    for (const [i, wire] of lines.entries()) {
      const el = wire.impact.element
      const opacity = levels[i] / 100
      if (+el.style.opacity !== opacity) el.style.opacity = opacity
    }
  })
  const nearest = (x) => clamp(Math.floor(x * lines.length), 0, lines.length - 1)
  g.addEventListener('pointermove', (e) => {
    if (g.hasPointerCapture(e.pointerId)) return
    const r = g.getBoundingClientRect()
    const next = nearest((e.clientX - r.left) / r.width)
    if (next !== selected) {
      highlight(next)
      read('Wire ' + (next + 1), freq(lines[next].hz) + ' · ' + fmt(lines[next].threshold) + ' dB')
    }
  })
  g.addEventListener('pointerleave', () => {
    highlight(-1)
    read()
  })
  listenAcross(g, m, effectTaps.snare.slice(1), {
    current: () => selected,
    at: nearest,
    select: highlight
  })
  plotField(g, m, ({ y }) => (y < 0.18 ? 'spread' : 'tune'))
  dragAxis(g, m, 'Tune wires', 'spread', 'tune', (key, control) => {
    if (key !== 'tune') return
    const initial = control.value
    return (p) => control.set(initial * 2 ** (-p.travel('y').dy * octaves))
  })
  live(g, () => place())
  return div('wire-view', g, caption)
}

export function snare(m) {
  const head = clearance(m)
  return row('wire-plots', head.node, tuning(m, head.mark))
}
