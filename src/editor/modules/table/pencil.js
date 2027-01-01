import { mark, pressed, short, span } from '../../fabric/elements.js'
import { openCommands, onContext } from '../../fabric/menu.js'
import { canvas } from '../../fabric/plot.js'
import { clamp } from '../../model/patch.js'
import { cycleScale, line, smoothRange } from '../../model/wavetable.js'
import { audioDrop } from '../../workspace/audio_file.js'
import { editor } from '../../workspace/context.js'
import { drag, segments } from '../../workspace/controls.js'
import { live } from '../../workspace/live.js'
import { current, frameActions, frameData, loadCycle } from './actions.js'
import { cycleTrace } from './spectrum.js'

const frame = (m) => frameData(m)[current(m)]

export function pencil(m, v) {
  const drawing = 'Shift for a line · Alt to rotate'
  const smoothing = 'Drag across a region · Up for more smoothing'
  const plot = canvas(v.soften ? smoothing : drawing, 'cycle-pencil bipolar')
  plot.dataset.listen = m.id
  plot.dataset.band = 'frame'
  const region = span('smooth-region')
  region.hidden = true
  plot.append(region)
  const original = cycleTrace(plot, 'stroke-original')
  const tool = segments('Wave tool', ['Draw', 'Smooth'], v.soften ? 'Smooth' : 'Draw', (name) => {
    v.soften = name === 'Smooth'
    mark(plot, v.soften ? smoothing : drawing)
  })
  tool.classList.add('wave-tool')
  tool.children[1].title = smoothing
  let scale = 1,
    prior
  const zoom = short(
    'Fit quiet frames',
    '',
    () => {
      v.fullScale = !v.fullScale
      prior = null
      plot.reactive()
    },
    'key cycle-zoom'
  )
  const previous = cycleTrace(plot, 'cycle-guide')
  const next = cycleTrace(plot, 'cycle-guide')
  const draw = cycleTrace(plot)
  const cursor = plot.handle('', 'cycle-cursor')
  cursor(-1, 0)
  const point = (p) => ({
    index: Math.round(p.x * frame(m).samples.length),
    value: clamp((0.5 - p.y) / 0.46, -1, 1)
  })
  drag(
    plot,
    'Draw cycle',
    (p) => ({
      index: current(m),
      smooth: v.soften,
      start: p.x,
      original: frame(m).samples.slice(),
      last: point(p),
      shift: p.ev.shiftKey,
      rotate: p.ev.altKey
    }),
    (p, stroke) => {
      const dest = point(p)
      if (stroke.smooth) {
        if (Math.abs(dest.index - stroke.last.index) < 3 && region.hidden) return
        region.hidden = false
        region.style.left = 100 * Math.min(p.x, stroke.start) + '%'
        region.style.width = 100 * Math.abs(p.x - stroke.start) + '%'
        original(stroke.original, scale)
      } else cursor(p.x, p.y)
      editor.session.reshape(m, (frames) => {
        const f = frameData(m, frames)[stroke.index]
        if (stroke.smooth) {
          const radius = (stroke.original.length / 64) * 2 ** clamp(-p.dy * 5, -4, 3)
          f.samples = smoothRange(stroke.original, stroke.last.index, dest.index, radius)
        } else if (stroke.rotate) {
          const { length } = stroke.original
          const offset = Math.round(p.dx * length)
          f.samples = stroke.original.map(
            (_, i) => stroke.original[(((i - offset) % length) + length) % length]
          )
        } else {
          f.samples = (stroke.shift ? stroke.original : f.samples).slice()
          line(f.samples, stroke.last, dest, scale)
          if (!stroke.shift) stroke.last = dest
        }
      })
    },
    () => {
      cursor(-1, 0)
      original(null)
      region.hidden = true
    }
  )
  audioDrop(plot, (file) => loadCycle(m, file))
  onContext(plot, (_, point) => openCommands(plot, 'Frame', frameActions(m), point))
  live(plot, () => {
    const data = frameData(m),
      i = current(m)
    // keep the vertical ruler fixed under the pen, including the two guides.
    if (!plot.hasAttribute('data-active') && prior !== data[i].samples) {
      prior = data[i].samples
      const fit = cycleScale(prior, true)
      scale = v.fullScale ? Math.max(1, fit) : fit
      zoom.hidden = fit >= 1
      if (!zoom.hidden) {
        zoom.textContent = '×' + 1 / scale
        mark(zoom, v.fullScale ? 'Fit quiet frames' : 'Show full scale')
        pressed(zoom, !v.fullScale)
      }
      plot.text(scale > 1.001 ? '±' + scale.toFixed(2) : '')
    }
    previous(region.hidden && data[i - 1]?.samples, scale)
    next(region.hidden && data[i + 1]?.samples, scale)
    draw(data[i].samples, scale)
  })
  return { plot, zoom, tool }
}
