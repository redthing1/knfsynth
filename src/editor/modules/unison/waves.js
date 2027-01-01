import { math } from '../../../host/wasm/module.js'
import { defs, waveSpread } from '../../../knf/patch/catalog.js'
import { plotAxis } from '../../fabric/adjustment.js'
import { cmd, div, span } from '../../fabric/elements.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import { fmt } from '../../fabric/parameter.js'
import { canvas, curve } from '../../fabric/plot.js'
import { editor, param, stackSelection, val } from '../../workspace/context.js'
import { drag, pair } from '../../workspace/controls.js'
import { listenAcross } from '../../workspace/listen_path.js'
import { live, activePlot, plotChanges } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { choose, preview } from './selection.js'

const fields = [
  'unison',
  'shape',
  'skew',
  'charge',
  'pulseMix',
  'duty',
  'pulsePhase',
  ...Object.keys(waveSpread)
]

export function waveMenu(node, m) {
  function span(name, scale) {
    return cmd(name, () => {
      const s = editor.session
      s.begin(name + ' · ' + m.name, m)
      for (const key of Object.keys(waveSpread)) {
        const value = s.val(m, key)
        if (value) s.update(m, key, value * scale)
      }
      s.finish()
    })
  }
  onContext(node, (_, point) =>
    openCommands(node, m.name, [span('Reverse spans', -1), span('Reset spans', 0)], point)
  )
}

export function stackWaves(m) {
  const plot = canvas(
    'Wave span ↔ · Warp span ↕ · Drag root for centre · M to listen',
    'stack-waves'
  )
  const caption = span('wave-member')
  const scale = div('display wave-stack', plot)
  const controls = [pair(m, 'shape'), pair(m, 'waveSpan'), pair(m, 'skew'), pair(m, 'warpSpan')]
  for (const control of controls) control.classList.add('stack-wave-field')
  const paths = new Map()
  let voices = []

  const current = () => stackSelection(m)?.i
  const at = (_, y) => {
    if (!voices.length) return current()
    const voice = voices.reduce((a, b) => (Math.abs(b.y - y) < Math.abs(a.y - y) ? b : a))
    return voice.slot
  }

  const select = (slot) => choose(m, slot)
  function highlight(slot) {
    const next = voices.find((v) => v.slot === slot) || voices[0]
    if (!next) return
    for (const [i, path] of paths) {
      path.line.element.classList.toggle('chosen', i === next.slot)
      path.dot.element.classList.toggle('chosen', i === next.slot)
    }
    const label = defs.osc.shape.compact(next.wave) + ' · ' + fmt(next.warp, 1) + '%'
    if (caption.textContent !== label) caption.textContent = caption.title = label
  }

  // lay the waves out in spread order. tuning, pan and start phase do
  // not move the row that a held pointer is listening to.
  const draw = plotChanges(m, fields, (model) => {
    const waves = math.stackWaves(model).sort((a, b) => a.lane - b.lane)
    const count = waves.length
    const spacing = 1 / count
    const height = 0.39 * spacing
    for (const [slot, path] of paths) {
      if (waves.some((v) => v.slot === slot)) continue
      path.line.element.remove()
      path.dot.element.remove()
      paths.delete(slot)
    }

    let peak = 1
    for (const voice of waves) for (const x of voice.samples) peak = Math.max(peak, Math.abs(x))
    voices = waves.map(({ slot, lane, wave, warp, samples }, index) => {
      if (!paths.has(slot))
        paths.set(slot, { line: plot.trace('voice-cycle'), dot: plot.handle('', 'voice-dot') })
      const { line, dot } = paths.get(slot)
      const y = (index + 0.5) * spacing
      dot(0.028, y)
      line(
        curve(
          samples.length,
          (_, t) => y - (height / peak) * samples[Math.round(t * samples.length) % samples.length],
          0.065
        )
      )
      return { slot, lane, wave, warp, y }
    })
    caption.hidden = count === 1
    plot.dataset.band = count > 1 ? 'member' : ''
    plot.classList.toggle('many', count > 5)
    highlight(current())
  })

  live(plot, () => {
    if (scale.hidden) return
    draw()
    highlight(current())
  })
  activePlot(plot, m, (info) => {
    if (!scale.hidden) draw(info)
  })
  listenAcross(plot, m, 'member', { at, current, select, order: () => voices.map((v) => v.slot) })
  preview(plot, at, (slot) => {
    const centre = slot === 0 && voices.length > 1
    for (const [i, path] of paths) {
      const linked = slot !== undefined && (centre || i !== 0)
      path.dot.element.classList.toggle('linked', linked)
      path.line.element.classList.toggle('linked', linked)
    }
    for (const [i, control] of controls.entries()) {
      control.classList.toggle('linked', slot !== undefined && (centre ? i % 2 === 0 : i % 2 !== 0))
    }
  })
  waveMenu(plot, m)
  drag(
    plot,
    'Spread waves · ' + m.name,
    ({ x, y, w, h }) => {
      if (!voices.length) return false
      const voice = voices.find((v) => v.slot === at(x, y))
      select(voice.slot)
      const centre = !voice.lane && voices.length > 1
      const a = param(m, centre ? 'shape' : 'waveSpan')
      const b = param(m, centre ? 'skew' : 'warpSpan')
      const direction = Math.sign(voice.lane) || 1
      const factor = centre ? 1 : 2
      const across = plotAxis(a, w, w * factor)
      const up = plotAxis(b, h, h * factor)
      return ({ dx, dy, ev }) => {
        if (val(m, 'unison') === 1) {
          if (Math.abs(dx * w) <= 2 && Math.abs(dy * h) <= 2) return
          editor.session.update(m, 'unison', 3)
        }
        across(dx * direction, ev.shiftKey)
        up(-dy * direction, ev.shiftKey)
        read(a.name + ' ' + a.format(), b.name + ' ' + b.format())
      }
    },
    (p, move) => move(p)
  )
  return { scale, controls, extra: caption }
}
