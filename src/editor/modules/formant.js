import { math } from '../../host/wasm/module.js'
import { row, span } from '../fabric/elements.js'
import { freq } from '../fabric/parameter.js'
import { canvas } from '../fabric/plot.js'
import { pitchReferences } from '../model/oscillators.js'
import { editor, part, param, soundingPitch } from '../workspace/context.js'
import { drag, pair, plotField } from '../workspace/controls.js'
import { activePlot, live } from '../workspace/live.js'
import { read } from '../workspace/readout.js'
import { waveSettings } from './waveform.js'

// use a fixed frequency ruler. the editable window stays put as the
// keyboard and the modulators move the sounding partials underneath.
const bandControls = ['centre', 'bandwidth', 'tracking', 'widthTrack', 'core', 'width']
// leave room around the low-mid resonances without losing the top octave.
const knee = 1800
const start = 0.025
const scale = (1 - 2 * start) * (1 + knee / 20000)
const position = (f) => start + (scale * f) / (Math.max(0, f) + knee)
const frequency = (x) => (knee * (x - start)) / Math.max(0.001, scale - (x - start))
const top = 0.11,
  middle = 0.53

function partials({ hz, fundamental, first, stride, levels }) {
  let d = ''
  function bar(k, value) {
    const x = position(k * hz)
    if (value < 0.0005 || x < 0 || x > 1) return
    d += 'M' + (360 * x).toFixed(2) + ' 95v-' + (84 * Math.sqrt(value / 0.78)).toFixed(2)
  }
  bar(1, fundamental)
  for (let i = 0; i < levels.length; i++) bar(first + i * stride, levels[i])
  return d
}

function outline(centre, width) {
  let d = ''
  // sample in bandwidths so the two handles are on the curve even
  // when the whole band fits between adjacent screen pixels.
  for (let i = -26; i <= 26; i++) {
    const t = i / 20
    const x = position(centre + width * t)
    const y = top + (middle - top) * 2 * (1 - 2 ** (-4 * t * t))
    d += (d ? 'L' : 'M') + (360 * x).toFixed(2) + ' ' + (100 * y).toFixed(2)
  }
  return d
}

export function tracking(m) {
  return row(
    'band-follow',
    span('pair-name', 'Track'),
    pair(m, 'tracking', 'Centre'),
    pair(m, 'widthTrack', 'Width')
  )
}

function edit(g, m) {
  const centre = param(m, 'centre')
  const width = param(m, 'bandwidth')
  const unit = math.hz(60)
  const handle = g.handle('Centre')
  const edges = [g.handle('Width', 'node delay'), g.handle('Width', 'node delay')]
  const guide = g.trace('base-line')

  function locate(q) {
    const offset = Math.abs(q.y - middle) * q.h
    if (offset > 11 || Math.abs(q.y - top) < Math.abs(q.y - middle)) return 0
    const c = centre.value * unit
    const sign = !edges[0].element.hidden && frequency(q.x) < c ? -1 : 1
    const edge = position(c + sign * width.value * unit * 0.5)
    return edge >= 0 && edge <= 1 && Math.abs(edge - q.x) * q.w <= 12 ? sign : 0
  }
  plotField(g, m, (q) => (locate(q) ? 'bandwidth' : 'centre'))
  drag(
    g,
    'Shape ' + m.name,
    (q) => {
      const edge = locate(q)
      const p = edge ? width : centre
      const c = centre.value * unit
      let x = position(c + edge * width.value * unit * 0.5)
      let previous = 0
      if (!edge && !q.ev.shiftKey && Math.abs(q.x - x) * q.w > 9) x = q.x
      return ({ dx, ev }) => {
        x += (dx - previous) * (ev.shiftKey ? 0.1 : 1)
        previous = dx
        const hz = edge ? (frequency(x) - c) * 2 * edge : frequency(x)
        editor.session.update(m, p.key, hz / unit)
        read(p.name + ' ' + freq(p.value * unit), p.format() + ' at C4')
      }
    },
    (q, adjust) => adjust(q)
  )

  return () => {
    const c = centre.value * unit,
      w = width.value * unit
    guide(outline(c, w))
    handle(position(c), top)
    const left = position(c - w * 0.5)
    const right = position(c + w * 0.5)
    // keep one grip when a very narrow band would stack the two.
    edges[0](right - left < 0.06 ? -1 : left, middle)
    edges[1](right, middle)
  }
}

export function formant(m) {
  const g = canvas(
    'Move the centre or drag a square for width · dashed at C4 · bars before audio inputs',
    'formant-band'
  )
  const owner = part(m.id)
  const refs = pitchReferences(owner, [m]).reverse()
  const body = g.trace('shade')
  const bars = g.trace('main-line')
  const handles = edit(g, m)

  let playing, last
  function paint(info) {
    const rate = editor.audio?.sampleRate || 48000
    let hz = math.hz(soundingPitch(owner, info))
    for (const node of refs) hz = math.tuned(waveSettings(node, info), hz)
    const source = waveSettings(m, info)
    const pitch = math.tuned(source, hz)
    if (
      last &&
      last.pitch === pitch &&
      last.rate === rate &&
      bandControls.every((k) => last.source[k] === source[k])
    )
      return
    last = { pitch, rate, source }
    const band = math.formant(source, pitch, rate)
    bars(partials(band))
    body(outline(band.centre, band.bandwidth) + 'Z')
    g.text(freq(band.centre) + ' · ' + freq(band.bandwidth) + ' wide')
  }
  live(g, () => {
    handles()
    paint(playing)
  })
  activePlot(g, m, (info) => {
    playing = info
    paint(info)
  })
  return g
}
