import { math } from '../../../host/wasm/module.js'
import { stackControls, stackVoices } from '../../../knf/patch/catalog.js'
import { div, row, span } from '../../fabric/elements.js'
import { clamp } from '../../model/patch.js'
import { editor, signal, val, stackSelection } from '../../workspace/context.js'
import { axisTargets, pair, drag } from '../../workspace/controls.js'
import { live, activePlot, cursor, refresh } from '../../workspace/live.js'
import { followSelection } from '../../workspace/listening.js'
import { read } from '../../workspace/readout.js'
import { scanMap } from '../table/scan.js'
import { voiceMap, xRadius } from './map.js'

const resolution = 0.25
const pitchScale = Math.log1p(stackControls.detune.max / resolution)
const yRadius = 0.38
const extent = (cents) => Math.log1p(cents / resolution) / pitchScale
const cents = (y) => resolution * Math.expm1(clamp(y) * pitchScale)

// the outside pair has more travel at close tunings. keep the scale linear
// between those two voices so equal spacing also looks equal.
function height(pitch, range) {
  const limit = Math.max(Math.abs(pitch), range)
  return limit ? (pitch / limit) * extent(limit) : 0
}

function image(m) {
  function select(slot) {
    const state = stackSelection(m)
    if (!state || slot === state.i || map.voices.length < 2) return
    state.i = slot
    followSelection(m, 'member')
    refresh()
  }
  const map = voiceMap(
    m,
    'Stereo ↔ · Detune ↕ · Inner dots set spacing · M to listen',
    (voice, settings) => 0.5 - height(voice.cents, settings.detune) * yRadius,
    select
  )
  const { plot, markers } = map
  const pitches = []
  let launch, origin
  let playing = false
  const stems = plot.trace('wanders')

  function paint(info) {
    playing = !!info
    const moved = map.update(info)
    const { voices: positions, settings } = map
    if (moved) {
      plot.text(positions.length === 1 ? '' : '±' + +settings.detune.toFixed(1) + ' ct')
      for (const [i, voice] of positions.entries()) {
        if (!pitches[i]) {
          const pitch = span('drifting')
          pitch.hidden = true
          pitches.push(pitch)
          plot.append(pitch)
        }
        pitches[i].style.setProperty('--voice-weight', voice.weight)
      }
      for (let i = positions.length; i < pitches.length; ++i) pitches[i].hidden = true
    }

    const phase = signal(m, 'phase', info?.controls) * 0.01
    const played = info?.launch?.[m.id]
    // adding a member during a note invalidates the old launch order.
    const next = played?.length === positions.length ? played : null
    const same = launch === next || next?.every((v, i) => v === launch?.[i])
    if (info && !moved && phase === origin && same) return

    launch = next
    origin = phase
    plot.classList.toggle('struck', !!launch)
    const fixed = !val(m, 'restart')
    for (const [i, voice] of positions.entries()) {
      const start = fixed ? val(m, stackVoices[voice.slot].starts.main) * 0.01 : 0
      const angle = launch?.[i] ?? start + phase + voice.phase
      markers[i].style.transform = 'translate(-50%,-50%) rotate(' + angle + 'turn)'
    }
  }
  live(plot, () => {
    if (!playing) paint()
    map.highlight()
  })
  activePlot(plot, m, paint)
  cursor(plot, (info, elapsed) => {
    const { voices: positions, settings: previous } = map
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
      const x = positions[i].x * 360
      const start = positions[i].y * 100
      lines += 'M' + x + ' ' + start + 'V' + y
    }
    stems(lines)
  })

  axisTargets(plot, m, 'stereo', 'detune')
  gesture(plot, m, map.hit)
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
      const { settings, voice, i } = drawing(p)
      if (!settings) return false
      const offset = {
        detune: val(m, 'detune') - settings.detune,
        stereo: val(m, 'stereo') - settings.stereo,
        spacing: val(m, 'spacing') - settings.spacing
      }
      if (!voice) return { offset }
      const size = math.unison({ ...settings, detune: 1, stereo: 100 })[i]
      const inner = Math.abs(size.lane) < 1 && size.lane !== 0 && settings.detune > 0
      return { voice, size, offset, inner, range: settings.detune }
    },
    (q, { voice, size, offset, inner, range }) => {
      const move = q.travel()
      if (voice && !move.stepX && !move.stepY) return
      if (val(m, 'unison') === 1) editor.session.update(m, 'unison', 3)
      const dx = move.dx / xRadius,
        dy = -move.dy / yRadius
      const x = size?.pan ? (voice.pan + dx) / size.pan : (q.x - 0.5) / xRadius
      const y = size?.cents ? height(voice.cents, range) + dy : (0.5 - q.y) / yRadius
      const width = quantize('stereo', Math.abs(x) * 100 + offset.stereo)
      const key = inner ? 'spacing' : 'detune'
      const pitch = inner
        ? math.unisonSpacing(Math.abs(size.lane), (y * Math.sign(size.cents)) / extent(range))
        : cents(Math.abs(y)) / Math.abs(size?.cents || 1)
      const tune = quantize(key, pitch + offset[key])
      if (move.stepX || !voice) editor.session.update(m, 'stereo', width)
      if (move.stepY || !voice) editor.session.update(m, key, tune)
      read(
        m.name + ' · Unison',
        (inner ? 'Spacing ' + tune + '%' : '±' + tune + ' ct') + ' · ' + width + '%'
      )
    }
  )
}

export function placement(m) {
  const display = div('display')
  if (m.kind !== 'table') {
    display.append(image(m))
    return display
  }
  display.append(div('voice-positions', image(m), scanMap(m, 'unison')))
  const multi = val(m, 'cycles').rows.length > 1
  const spread = (axis) => pair(m, 'spread' + axis, [span('spread-label', 'Spread '), axis])
  display.append(row('spread-pairs', spread('X'), multi && spread('Y')))
  return display
}
