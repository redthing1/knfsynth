import { math } from '../../../host/wasm/module.js'
import { defs, waveSpread } from '../../../knf/patch/catalog.js'
import { plotAxis } from '../../fabric/adjustment.js'
import { cmd, div, row, short, span } from '../../fabric/elements.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import { fmt } from '../../fabric/parameter.js'
import { canvas, curve } from '../../fabric/plot.js'
import { editor, param, stackSelection, val } from '../../workspace/context.js'
import { drag, pair } from '../../workspace/controls.js'
import { listenAcross } from '../../workspace/listen_path.js'
import { tap, followSelection } from '../../workspace/listening.js'
import { live, activePlot, plotChanges } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'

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
  const phones = tap(m, 'member')
  const caption = span('wave-member')
  const add = short('Add a pair to ' + m.name, '+ Pair', () => param(m, 'unison').set(3))
  const scale = div('display wave-stack', plot, row('wave-selection', phones, caption, add))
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

  function select(slot) {
    const next = voices.find((v) => v.slot === slot) || voices[0]
    if (!next) return
    for (const [i, path] of paths) {
      path.line.element.classList.toggle('chosen', i === next.slot)
      path.dot.element.classList.toggle('chosen', i === next.slot)
    }
    const name = next.slot ? 'V' + next.slot : 'Root'
    const label = name + ' · ' + defs.osc.shape.compact(next.wave) + ' · ' + fmt(next.warp, 1) + '%'
    if (caption.textContent !== label) caption.textContent = caption.title = label
    if (current() === next.slot || voices.length === 1) return
    stackSelection(m).i = next.slot
    followSelection(m, 'member')
  }

  // lay the waves out in spread order. tuning, pan and start phase do
  // not move the row that a held pointer is listening to.
  const draw = plotChanges(m, fields, (model) => {
    const waves = math.stackWaves(model).sort((a, b) => b.lane - a.lane)
    const count = waves.length
    const spacing = 1 / count
    const height = Math.max(0.095, 0.39 * spacing)
    for (const [slot, path] of paths) {
      if (waves.some((v) => v.slot === slot)) continue
      path.line.element.remove()
      path.dot.element.remove()
      paths.delete(slot)
    }

    let peak = 1
    for (const voice of waves) for (const x of voice.samples) peak = Math.max(peak, Math.abs(x))
    voices = waves.map(({ slot, lane, wave, warp, samples }) => {
      if (!paths.has(slot))
        paths.set(slot, { line: plot.trace('voice-cycle'), dot: plot.handle('', 'voice-dot') })
      const { line, dot } = paths.get(slot)
      const y = 0.5 - lane * (0.5 - Math.max(0.13, 0.5 * spacing))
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
    add.hidden = count !== 1
    phones.hidden = caption.hidden = count === 1
    plot.dataset.band = count > 1 ? 'member' : ''
    plot.classList.toggle('many', count > 5)
    select(current())
  })

  live(plot, () => {
    if (!scale.hidden) draw()
  })
  activePlot(plot, m, (info) => {
    if (!scale.hidden) draw(info)
  })
  listenAcross(plot, m, 'member', { at, current, select, order: () => voices.map((v) => v.slot) })
  waveMenu(plot, m)
  phones.addEventListener('click', () => phones.focus({ preventScroll: true }))
  phones.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || !voices.length) return
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    e.stopPropagation()
    const i = voices.findIndex((v) => v.slot === current())
    const delta = e.key === 'ArrowUp' ? -1 : 1
    select(voices[(i + delta + voices.length) % voices.length].slot)
  })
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
  return { scale, controls, show: () => select(current()) }
}
