import { pressed, textButton as viewButton } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { clamp, partEnabled, read } from '../model/patch.js'
import { editor } from './context.js'

let current
const endAudition = () => current?.()
function ownAudition(stop) {
  endAudition()
  current = stop
  return () => {
    if (current === stop) current = undefined
  }
}

function previewNote(patch, pad, parts, alt) {
  const key = pad?.key ?? editor.view.note
  const v = pad ? (alt ? 62 : 112) : alt ? 52 : editor.view.rangeVel
  const note = { id: 'audition', key, v, pad: pad?.id || '', alt, whenIdle: true }
  const scope = pad ? pad.id + (alt ? 'B' : 'A') : ''

  // keep the played pitch before matching touch. both coordinates must
  // belong to the same active range on the stroke we're about to hear.
  let best = Infinity
  for (const b of parts) {
    if (!partEnabled(b, patch.local[scope])) continue
    const pitch = pad ? key : clamp(key, b.keyLow, b.keyHigh)
    const velocity = clamp(v, read(patch, b, 'velLow', scope), read(patch, b, 'velHigh', scope))
    const distance = 128 * Math.abs(pitch - key) + Math.abs(velocity - v)
    if (distance >= best) continue

    note.key = pitch
    note.v = velocity
    best = distance
    if (!distance) break
  }
  return note
}

// a tap plays one note. hold to play longer or to hear the current loop
// through the candidate patch. the audition owns only its own key.
function audition(prepare, report, label) {
  const { session: s, audio } = editor
  const button = viewButton(
    label || 'Hear',
    (e) => {
      if (!e.detail) start(e)
    },
    label ? 'icon hear' : 'key hear',
    label ? symbol('headphones') : [symbol('right'), 'Hear']
  )
  const hint = s.kit && !s.scope ? ' · Shift for the other stroke' : ''
  button.title = (label ? label + ' · ' : '') + 'Hold to listen in this patch' + hint
  let release,
    dialog,
    sounding = false,
    note = false,
    timeout,
    pressedAt

  function stop() {
    if (!sounding) return
    clearTimeout(timeout)
    timeout = undefined
    sounding = false
    window.removeEventListener('blur', stop)
    dialog?.removeEventListener('close', stop)
    release()
    pressed(button, false)
    if (note) audio.off('audition', true)
    note = false
    if (editor.session === s) audio.audition(null)
  }

  function start(event) {
    if (button.disabled || editor.session !== s) return
    try {
      const candidate = prepare()
      if (!candidate) return
      const { patch, pad, parts, scope } = candidate
      release = ownAudition(stop)
      sounding = true
      window.addEventListener('blur', stop)
      dialog = button.closest('dialog')
      dialog?.addEventListener('close', stop)
      pressed(button, true)
      audio.audition(patch, { monitor: candidate.monitor })
      if (!editor.playing || !patch.seq.events.some((e) => e.pad === (pad?.id || ''))) {
        const alt = pad && scope ? scope === 'B' : !!event.shiftKey
        note = true
        audio.hit(previewNote(patch, pad, parts, alt))
      }
      pressedAt = event.timeStamp
      if (event.type === 'click') timeout = setTimeout(stop, 1000)
    } catch (error) {
      stop()
      report(error)
    }
  }
  button.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return
    button.setPointerCapture(e.pointerId)
    start(e)
  }
  button.onpointerup = (e) => {
    if (!e.isPrimary || e.button !== 0 || !sounding) return
    if (e.timeStamp - pressedAt < 240) timeout = setTimeout(stop, 1000)
    else stop()
  }
  button.onpointercancel = stop
  button.onlostpointercapture = () => {
    if (!timeout) stop()
  }
  return { button, stop }
}

export { audition, ownAudition, endAudition }
