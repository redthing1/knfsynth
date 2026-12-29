import { pressed, textButton as viewButton } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { clamp, partEnabled, read } from '../model/patch.js'
import { say } from './messages.js'
import { editor } from './context.js'

let current
const endAudition = () => current?.stop()
export const auditionFrame = (info) => current?.draw?.(info)
function ownAudition(stop, draw) {
  endAudition()
  current = { stop, draw }
  return () => {
    if (current?.stop === stop) {
      current = undefined
      draw?.()
    }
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

export function listening(select) {
  return {
    select(trial) {
      this.current = trial
      select?.(trial)
    }
  }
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
  button.title = (label || 'Hold to listen') + (s.kit && !s.scope ? ' · Shift for alternate' : '')
  const trial = { button, stop, hold, refresh, play: () => start(), leave, held: () => key }
  let release,
    dialog,
    key,
    previous,
    sounding = false,
    note = false,
    timeout,
    duration,
    pressedAt

  // handing a running loop to another button keeps the patch sounding
  // until its replacement arrives.
  function leave() {
    clearTimeout(timeout)
    timeout = undefined
    sounding = false
    key = undefined
    previous = undefined
    pressedAt = undefined
    window.removeEventListener('keyup', releaseKey, true)
    window.removeEventListener('blur', stop)
    dialog?.removeEventListener('close', stop)
    release()
    pressed(button, false)
    endNote()
    if (trial.loop?.current === trial) trial.loop.select()
  }

  function stop() {
    if (!sounding) return
    leave()
    if (editor.session === s) audio.audition(null)
  }

  function endNote() {
    if (note) audio.off('audition', true)
    note = false
  }

  // moving between rows with space held replaces just the candidate.
  // restoring the original between them would publish two programs per step.
  function sound(candidate, shiftKey) {
    endNote()
    const { patch, pad, parts, scope, monitor } = candidate
    duration = candidate.duration
    audio.audition(patch, { monitor, whole: !!duration })
    if (editor.playing && patch.seq.events.some((e) => e.pad === (pad?.id || ''))) return
    const alt = pad && scope ? scope === 'B' : shiftKey
    note = true
    const strike = previewNote(patch, pad, parts, alt)
    if (duration) {
      strike.whenIdle = false
      strike.v = 127
    }
    audio.hit(strike)
  }

  function start(event) {
    if (button.disabled || editor.session !== s) return
    if (event && sounding && duration) return stop()
    const active = trial.loop?.current
    // a path change can rebuild the list while space is still down.
    const press = event || active?.held()
    try {
      if (active !== trial) {
        const candidate = prepare()
        if (!candidate) {
          if (!event) active?.stop()
          return
        }
        active?.leave()
        release = ownAudition(stop, trial.draw)
        sounding = true
        window.addEventListener('blur', stop)
        dialog = button.closest('dialog')
        dialog?.addEventListener('close', stop)
        pressed(button, true)
        sound(candidate, !!press?.shiftKey)
        if (!note) trial.loop?.select(trial)
      }
      previous = event && active
      pressedAt = press?.timeStamp
      if (press?.type === 'keydown') {
        key = press
        window.addEventListener('keyup', releaseKey, true)
      }
      if (!press || press.type === 'click') end()
    } catch (error) {
      if (!event) active?.stop()
      stop()
      report(error)
    }
  }

  function refresh() {
    if ((!key && trial.loop?.current !== trial) || button.disabled || editor.session !== s)
      return stop()
    try {
      const candidate = prepare()
      if (candidate) sound(candidate, !!key?.shiftKey)
      else stop()
    } catch (error) {
      stop()
      report(error)
    }
  }

  function end(e) {
    const inside =
      !trial.loop ||
      e?.type !== 'pointerup' ||
      button.contains(document.elementFromPoint(e.clientX, e.clientY))
    const tap = !e || (inside && e.timeStamp - pressedAt < 240)
    const old = previous
    previous = undefined
    pressedAt = undefined

    // a tap toggles the loop. a hold compares against the last selection.
    if (tap) {
      if (old === trial) stop()
      else if (!trial.loop || note) timeout = setTimeout(stop, duration ?? 1000)
    } else if (!old) stop()
    else if (old !== trial) old.play()
  }

  function releaseKey(e) {
    if (!key || e.key !== key.key) return
    window.removeEventListener('keyup', releaseKey, true)
    key = undefined
    end(e)
  }

  function hold(e) {
    if (e.key !== ' ' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
    e.preventDefault()
    if (!e.repeat) start(e)
  }

  button.onkeydown = hold
  button.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return
    button.setPointerCapture(e.pointerId)
    start(e)
  }
  button.onpointerup = (e) => {
    if (!e.isPrimary || e.button !== 0 || !sounding) return
    end(e)
  }
  button.onpointercancel = stop
  button.onlostpointercapture = () => {
    if (!timeout && (pressedAt != null || trial.loop?.current !== trial)) stop()
  }
  return trial
}

const report = (error) => say(error.message)

export function acceptChoice(make, accepted) {
  try {
    const result = make().commit()
    accepted?.(result)
  } catch (error) {
    report(error)
  } finally {
    endAudition()
  }
}

export function audibleItem(name, make, accepted) {
  const trial = audition(() => make().hear(), report, 'Hear ' + name)
  return { name, trial, tool: trial.button, action: () => acceptChoice(make, accepted) }
}

export { audition, ownAudition, endAudition }
