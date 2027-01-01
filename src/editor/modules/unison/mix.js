import { math } from '../../../host/wasm/module.js'
import { stackVoices } from '../../../knf/patch/catalog.js'
import { resetGesture } from '../../fabric/input.js'
import { fmt } from '../../fabric/parameter.js'
import { resetVoiceMix } from '../../model/stack.js'
import { clamp } from '../../model/patch.js'
import { editor, stackSelection, val } from '../../workspace/context.js'
import { axisTargets, drag } from '../../workspace/controls.js'
import { live, activePlot } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { dragging, voiceMap, xRadius } from './map.js'

const floor = 0.77
const travel = 0.67
const side = (pan) =>
  Math.abs(pan) < 0.005 ? 'Centre' : (pan < 0 ? 'L ' : 'R ') + Math.round(100 * Math.abs(pan))

export function voiceMix(m, select) {
  const map = voiceMap(
    m,
    'Pan ↔ · Level ↕ · Shift for fine · M to listen',
    (v, settings) => floor - (travel * settings[stackVoices[v.slot].level]) / 100,
    (slot) => select(stackVoices[slot]),
    { fullWidth: true }
  )
  const { plot } = map
  plot.classList.add('voice-mix')
  const stems = plot.trace('voice-origin')
  let bind, restore
  plot.select = (voice) => {
    if (bind) bind(voice.lean, voice.level)
    else bind = axisTargets(plot, m, voice.lean, voice.level)
    restore = { reset: () => resetVoiceMix(editor.session, m, voice) }
  }
  plot.addEventListener('pointerdown', (e) => {
    if (e.button === 2 || e.ctrlKey) {
      const bounds = plot.getBoundingClientRect()
      map.hit({
        x: (e.clientX - bounds.left) / bounds.width,
        y: (e.clientY - bounds.top) / bounds.height
      })
    }
  })
  resetGesture(plot, () => restore)

  let centres = []
  let playing = false

  function paint(info) {
    playing = !!info
    if (plot.hidden || !map.update(info)) return
    const { voices } = map
    if (centres.length !== voices.length) {
      centres = math.unison({ kind: m.kind, unison: voices.length, stereo: 100 })
    }
    const edge = 360 * xRadius
    let lines = ''
    for (const [i, v] of voices.entries()) {
      const x = 180 + centres[i].pan * edge
      const y = v.y * 100
      lines += 'M' + x + ' ' + y + 'V10M' + x + ' ' + y + 'H' + v.x * 360
    }
    stems(lines)
    caption()
  }

  function caption() {
    const v = map.voices.find((v) => v.slot === stackSelection(m)?.i)
    if (!v) return plot.text('')
    const voice = stackVoices[v.slot]
    const place = map.settings.stereo ? side((v.pan * map.settings.stereo) / 100) : 'Stereo 0'
    plot.text(place + ' · ' + fmt(map.settings[voice.level], 0) + '%')
  }

  live(plot, () => {
    if (plot.hidden) return
    if (!playing) paint()
    map.highlight()
    caption()
  })
  activePlot(plot, m, paint)

  drag(
    plot,
    'Mix ' + m.name,
    (q) => {
      const { settings, voice, i, place } = map.hit(q, true)
      if (!voice || !settings || !centres[i]) return false
      const target = stackVoices[voice.slot]
      return {
        target,
        place,
        origin: centres[i].pan,
        pan: voice.pan,
        width: settings.stereo / 100,
        level: settings[target.level],
        offset: val(m, target.level) - settings[target.level],
        shift: val(m, target.lean) - settings[target.lean]
      }
    },
    (q, start) => {
      if (!dragging(q, start)) return
      const { target, origin, width, place } = start
      const { dx, dy, stepX, stepY } = q.travel()
      if (!stepX && !stepY) return
      const pan = clamp(place ? (q.x - 0.5) / xRadius : start.pan + dx / xRadius, -1, 1)
      const level = clamp(
        place ? (100 * (floor - q.y)) / travel : start.level - (100 * dy) / travel,
        0,
        100
      )
      if (stepX || place) {
        const lean = math.unisonLean(origin, pan)
        editor.session.update(m, target.lean, lean + start.shift)
      }
      if (stepY || place) editor.session.update(m, target.level, level + start.offset)
      read(target.name, (width ? side(pan * width) : 'Stereo 0') + ' · ' + fmt(level) + '%')
    }
  )
  return plot
}
