import { pressed, textButton as viewButton } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { clamp } from '../model/patch.js'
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

// a tap plays one note. hold to play longer or to hear the current loop
// through the candidate patch. the audition owns only its own key.
function audition(dialog, selection, report) {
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
      const alt = pad && !bundle.pad && s.scope ? s.scope === 'B' : event.shiftKey
      const part = bundle.parts[0]
      const key = pad ? pad.key : clamp(editor.view.note, part.keyLow, part.keyHigh)
      const velocity = pad ? (alt ? 62 : 112) : alt ? 52 : editor.view.rangeVel
      release = ownAudition(stop)
      sounding = true
      pressed(button, true)
      audio.audition(patch)
      if (pad || !editor.playing || !patch.seq.events.length) {
        note = true
        audio.hit({
          id: 'borrow',
          key,
          v: clamp(velocity, part.velLow, part.velHigh),
          pad: pad?.id || '',
          alt: !!alt
        })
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
  window.addEventListener('blur', stop)
  dialog.addEventListener(
    'close',
    () => {
      stop()
      window.removeEventListener('blur', stop)
    },
    { once: true }
  )
  return { button, stop }
}

export { audition, ownAudition, endAudition }
