import { pressed, textButton as viewButton } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { clamp, read } from '../model/patch.js'
import { editor } from '../workspace/context.js'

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
  const note = { id: 'borrow', key, v, pad: pad?.id || '', alt }
  const scope = pad ? pad.id + (alt ? 'B' : 'A') : ''
  const enabled = (m) => read(patch, m, 'on', scope)

  // keep the played pitch before matching touch. both coordinates must
  // belong to the same active range on the stroke we're about to hear.
  let best = Infinity
  for (const b of parts) {
    if (!enabled(b) || !enabled(b.amp) || !b.sources.some(enabled)) continue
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
function audition(selection, report) {
  const { session: s, audio } = editor
  const button = viewButton(
    'Hear',
    (e) => {
      if (!e.detail) start(e)
    },
    'key hear',
    [symbol('right'), 'Hear']
  )
  const hint = s.kit && !s.scope ? ' · Shift for the other stroke' : ''
  button.title = 'Hold to listen in this patch' + hint
  let release,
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
    release()
    pressed(button, false)
    if (note) audio.off('borrow', true)
    note = false
    if (editor.session === s) audio.audition(null)
  }

  function start(event) {
    const bundle = selection()
    if (!bundle || button.disabled || editor.session !== s) return
    try {
      const { patch, pad } = s.audition(bundle)
      release = ownAudition(stop)
      sounding = true
      window.addEventListener('blur', stop)
      pressed(button, true)
      audio.audition(patch)
      if (pad || !editor.playing || !patch.seq.events.length) {
        const alt = pad && !bundle.pad && s.scope ? s.scope === 'B' : !!event.shiftKey
        const added = patch.parts.slice(s.p.parts.length)
        note = true
        audio.hit(previewNote(patch, pad, added, alt))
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
