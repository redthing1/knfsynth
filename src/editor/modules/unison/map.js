import { math } from '../../../host/wasm/module.js'
import { stackControls } from '../../../knf/patch/catalog.js'
import { span } from '../../fabric/elements.js'
import { canvas } from '../../fabric/plot.js'
import { stackOrder } from '../../model/stack.js'
import { signal, stackSelection } from '../../workspace/context.js'
import { listenAcross } from '../../workspace/listen_path.js'
import { preview } from './selection.js'

const fields = Object.keys(stackControls)
export const xRadius = 0.43

export function innerLane(voice, settings) {
  return voice && Math.abs(voice.lane) < 1 && voice.lane !== 0 && settings.detune > 0
}

// A tiny wobble when picking a handle must not write an edit.
export function dragging(q, start) {
  start.moving ||= Math.hypot(q.dx * q.w, q.dy * q.h) > 2
  return start.moving
}

export function voiceMap(m, title, height, select, { fullWidth = false } = {}) {
  const plot = canvas(title, 'unison')
  plot.trace('gate-line')('M180 0V100M0 50H360')
  const left = span('ear left', 'L')
  const right = span('ear right', 'R')
  plot.append(left, right)
  const current = () => stackSelection(m)?.i
  const markers = []
  let settings,
    voices = []

  // keep the selected voice reachable even when several dots coincide.
  function nearest(x, y, limit = Infinity) {
    const w = plot.clientWidth,
      h = plot.clientHeight
    let selected = -1
    for (const [i, voice] of voices.entries()) {
      const distance = Math.hypot((voice.x - x) * w, (voice.y - y) * h)
      if (distance < limit || (distance === limit && voice.slot === current())) {
        selected = i
        limit = distance
      }
    }
    return selected
  }

  const listen = listenAcross(plot, m, 'member', {
    current,
    select,
    at: (x, y) => voices[nearest(x, y)]?.slot ?? current(),
    order: () => stackOrder(voices.length).map((v) => v.slot)
  })

  preview(
    plot,
    (x, y) => nearest(x, y, 11),
    (i) => {
      const target = voices[i]
      const one = fullWidth || target?.slot === 0
      const slot = target?.slot ?? current()
      for (const [j, voice] of voices.entries()) {
        const moves = one ? voice.slot === slot : voice.slot !== 0
        markers[j].classList.toggle('linked', i !== undefined && moves)
      }
      if (one || i === undefined || voices.length < 2) delete plot.dataset.spread
      else plot.dataset.spread = innerLane(target, settings) ? 'spacing' : 'detune'
    }
  )

  function hit(q, placeCurrent = false) {
    const i = nearest(q.x, q.y, 11)
    if (i < 0 && placeCurrent) {
      const slot = voices.findIndex((v) => v.slot === current())
      return { settings, voice: voices[slot], i: slot, place: true }
    }
    const voice = voices[i]
    if (voice) select(voice.slot)
    return { settings, voice, i }
  }

  function highlight() {
    for (const [i, v] of voices.entries())
      markers[i].classList.toggle('chosen', v.slot === current())
  }

  function update(info) {
    const next = { kind: m.kind }
    let moved = !settings
    function read(key) {
      next[key] = signal(m, key, info?.controls)
      moved ||= next[key] !== settings[key]
    }
    for (const key of fields) read(key)
    for (const { level, lean } of stackOrder(next.unison)) {
      read(level)
      read(lean)
    }
    if (!moved) return false

    settings = next
    // zoom into the stack while mixing. spread always shows both speakers.
    voices = math.unison(fullWidth ? { ...settings, stereo: 100 } : settings)
    if (fullWidth) {
      left.textContent = 'L ' + Math.round(settings.stereo)
      right.textContent = 'R ' + Math.round(settings.stereo)
    }
    listen(voices.length > 1)
    plot.classList.toggle('crowded', voices.length > 9)
    for (const [i, voice] of voices.entries()) {
      if (!markers[i]) {
        const dot = span('placement')
        dot.setAttribute('aria-hidden', 'true')
        markers.push(dot)
        plot.append(dot)
      }
      const dot = markers[i]
      dot.hidden = false
      dot.style.setProperty('--voice-weight', voice.weight)
      voice.x = 0.5 + voice.pan * xRadius
      voice.y = height(voice, settings)
      dot.style.left = voice.x * 100 + '%'
      dot.style.top = voice.y * 100 + '%'
    }
    for (let i = voices.length; i < markers.length; ++i) markers[i].hidden = true
    highlight()
    return true
  }

  return {
    plot,
    markers,
    hit,
    update,
    highlight,
    get settings() {
      return settings
    },
    get voices() {
      return voices
    }
  }
}
