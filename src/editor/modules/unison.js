import { math } from '../../host/wasm/module.js'
import { stackControls } from '../../knf/patch/catalog.js'
import { div, row, span } from '../fabric/elements.js'
import { canvas } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { editor, signal, val } from '../workspace/context.js'
import { pair, drag, fader } from '../workspace/controls.js'
import { live, activePlot, cursor } from '../workspace/live.js'
import { scanMap } from './table/scan.js'
import { read } from '../workspace/readout.js'

const resolution = 0.25
const pitchScale = Math.log1p(stackControls.detune.max / resolution)
const xRadius = 0.43,
  yRadius = 0.38
const fields = Object.keys(stackControls)
const extent = (cents) => Math.log1p(cents / resolution) / pitchScale
const cents = (y) => resolution * Math.expm1(clamp(y) * pitchScale)

// the outside pair has more travel at close tunings. keep the scale linear
// between those two voices so equal spacing also looks equal.
function height(pitch, range) {
  const limit = Math.max(Math.abs(pitch), range)
  return limit ? (pitch / limit) * extent(limit) : 0
}

function image(m) {
  const plot = canvas('Stereo ↔ · Detune ↕ · Inner dots set spacing', 'unison')
  const axis = plot.trace('gate-line')
  axis('M180 0V100M0 50H360')
  plot.append(span('ear left', 'L'), span('ear right', 'R'))
  const markers = [],
    pitches = []
  let positions = []
  let previous
  const stems = plot.trace('wanders')
  const paint = (info) => {
    const settings = { kind: m.kind }
    for (const key of fields) settings[key] = signal(m, key, info?.controls)
    if (previous && fields.every((k) => previous[k] === settings[k])) return
    previous = settings
    const voices = math.unison(settings)
    positions = voices
    plot.classList.toggle('crowded', voices.length > 9)
    plot.text(voices.length === 1 ? '' : '±' + +settings.detune.toFixed(1) + ' ct')
    for (const [i, voice] of voices.entries()) {
      if (!markers[i]) {
        const dot = span('placement')
        dot.setAttribute('aria-hidden', 'true')
        const pitch = span('drifting')
        pitch.hidden = true
        markers.push(dot)
        pitches.push(pitch)
        plot.append(dot, pitch)
      }
      const dot = markers[i]
      dot.hidden = false
      dot.style.setProperty('--voice-weight', voice.weight)
      pitches[i].style.setProperty('--voice-weight', voice.weight)
      dot.style.left = (0.5 + voice.pan * xRadius) * 100 + '%'
      dot.style.top = (0.5 - height(voice.cents, settings.detune) * yRadius) * 100 + '%'
      dot.style.transform = 'translate(-50%,-50%) rotate(' + voice.phase + 'turn)'
    }
    for (let i = voices.length; i < markers.length; ++i) {
      markers[i].hidden = pitches[i].hidden = true
    }
  }
  live(plot, () => paint())
  activePlot(plot, m, paint)
  cursor(plot, (info, elapsed) => {
    if (!previous) return
    const at = info?.cursor?.[m.id]
    if (at == null || !previous.wander) {
      for (const pitch of pitches) pitch.hidden = true
      stems('')
      return
    }
    const voices = math.unison(previous, at + elapsed * previous.wanderRate * 0.001)
    let lines = ''
    for (const [i, v] of voices.entries()) {
      const pitch = pitches[i]
      pitch.hidden = !v.weight
      if (pitch.hidden) continue
      pitch.style.left = markers[i].style.left
      const y = (0.5 - height(v.cents, previous.detune) * yRadius) * 100
      pitch.style.top = y + '%'
      const x = (0.5 + v.pan * xRadius) * 360
      const start = (0.5 - height(positions[i].cents, previous.detune) * yRadius) * 100
      lines += 'M' + x + ' ' + start + 'V' + y
    }
    stems(lines)
  })

  gesture(plot, m, () => ({ positions, settings: previous }))
  return plot
}

function quantize(key, value) {
  const { min, max } = stackControls[key]
  return Math.round(clamp(value, min, max) * 10) / 10
}

function gesture(plot, m, drawing) {
  drag(
    plot,
    'Spread ' + m.name,
    (p) => {
      // keep an inner voice under the pointer. a drag in empty space places
      // the outer pair directly. clicking a dot alone leaves the sound intact.
      const { positions, settings } = drawing()
      if (!settings) return false
      let nearest = -1,
        distance = 11
      for (const [i, v] of positions.entries()) {
        const x = 0.5 + v.pan * xRadius,
          y = 0.5 - height(v.cents, settings.detune) * yRadius
        const d = Math.hypot((p.x - x) * p.w, (p.y - y) * p.h)
        if (d < distance) {
          nearest = i
          distance = d
        }
      }
      const offset = {
        detune: val(m, 'detune') - settings.detune,
        stereo: val(m, 'stereo') - settings.stereo,
        spacing: val(m, 'spacing') - settings.spacing
      }
      if (nearest < 0) return { offset }
      const voice = positions[nearest]
      const size = math.unison({ ...settings, detune: 1, stereo: 100 })[nearest]
      const inner = Math.abs(size.pan) < 1 && size.pan !== 0 && settings.detune > 0
      return { voice, size, offset, inner, range: settings.detune }
    },
    (q, { voice, size, offset, inner, range }) => {
      if (voice && !q.dx && !q.dy) return
      if (val(m, 'unison') === 1) editor.session.update(m, 'unison', 3)
      const scale = q.ev.shiftKey ? 0.1 : 1
      const dx = (q.dx * scale) / xRadius,
        dy = (-q.dy * scale) / yRadius
      const x = size?.pan ? (voice.pan + dx) / size.pan : (q.x - 0.5) / xRadius
      const y = size?.cents ? height(voice.cents, range) + dy : (0.5 - q.y) / yRadius
      const width = quantize('stereo', Math.abs(x) * 100 + offset.stereo)
      const key = inner ? 'spacing' : 'detune'
      const pitch = inner
        ? math.unisonSpacing(Math.abs(size.pan), (y * Math.sign(size.cents)) / extent(range))
        : cents(Math.abs(y)) / Math.abs(size?.cents || 1)
      const tune = quantize(key, pitch + offset[key])
      if (q.dx || !voice) editor.session.update(m, 'stereo', width)
      if (q.dy || !voice) editor.session.update(m, key, tune)
      read(
        m.name + ' · Unison',
        (inner ? 'Spacing ' + tune + '%' : '±' + tune + ' ct') + ' · ' + width + '%'
      )
    }
  )
}

export function unison(m) {
  const display = div('display')
  if (m.kind === 'table') {
    display.append(div('voice-positions', image(m), scanMap(m, 'unison')))
    const multi = val(m, 'cycles').rows.length > 1
    const spread = (axis) => pair(m, 'spread' + axis, [span('spread-label', 'Spread '), axis])
    display.append(row('spread-pairs', spread('X'), multi && spread('Y')))
  } else display.append(image(m))
  return row(
    'module-content stack-content',
    display,
    div('voice-weight', span('', 'Outer'), fader(m, 'weight', { caption: '' }), span('', 'Inner')),
    div('parameters', pair(m, 'unison', 'Voices', true), pair(m, 'scatter'), pair(m, 'wanderRate'))
  )
}
