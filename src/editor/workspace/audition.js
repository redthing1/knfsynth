import { pressed, textButton as viewButton } from '../fabric/elements.js'
import { captureDrag, holdTime } from '../fabric/input.js'
import { symbol } from '../fabric/symbols.js'
import { clamp, partEnabled, read } from '../model/patch.js'
import { say } from './messages.js'
import { editor, get, part, referenceKey } from './context.js'

let current
const endAudition = () => current?.stop()
// The next performance takes over a one-shot preview. A held comparison
// stays live so it can be played from the instrument's keys.
export function endTappedAudition() {
  if (current?.tapped?.()) endAudition()
}
export function auditionFrame(info) {
  current?.draw?.(info)
  return current?.live
}
function ownAudition(stop, draw, { tapped, live } = {}) {
  endAudition()
  current = { stop, draw, tapped, live }
  return () => {
    if (current?.stop === stop) {
      current = undefined
      draw?.()
    }
  }
}

function previewNote({ patch, pad, parts, key = pad?.key ?? editor.view.note }, alt) {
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

// A pitch key plays the instrument as edited, including the current solo.
// Keep it out of pattern recording and let live notes take precedence.
let testKey = 0
export function hearPitch(m) {
  const { session: s, audio } = editor
  if (editor.playing || audio.info?.playing) return
  const owner = part(m.id)
  const pad = get(owner?.pad || s.pad)
  const target = { patch: s.p, pad, key: pad?.key ?? referenceKey, parts: owner ? [owner] : [] }
  const note = previewNote(target, s.scope === 'B')
  note.id = 'tune' + ++testKey
  audio.hit(note)
  setTimeout(() => audio.off(note.id), pad ? 172 : 420)
}

// an audition can borrow a loop or held keys. the optional extra
// note always belongs to its own input, even across engine changes.
export function auditionVoice(audio) {
  let note = false
  function release() {
    if (note) audio.off('audition', true)
    note = false
  }
  function update({ patch, monitor, band, index, solo, duration }) {
    audio.audition(patch, { monitor, band, index, solo, whole: !!duration })
  }
  function play(candidate, shiftKey) {
    const { patch, pad, scope, duration } = candidate
    release()
    update(candidate)
    if (editor.playing && patch.seq.events.some((e) => e.pad === (pad?.id || ''))) return
    const alt = pad && scope ? scope === 'B' : shiftKey
    const strike = previewNote(candidate, alt)
    if (duration) {
      strike.whenIdle = false
      strike.v = 127
    }
    note = true
    audio.hit(strike)
  }
  return { play, update, release, note: () => note }
}

export function listening(select) {
  return {
    // A tapped note can still respond to an edit. Only a loop stays latched.
    select(trial, note) {
      this.playing = trial
      this.current = note ? undefined : trial
      select?.(this.current)
    }
  }
}

// a tap plays one note. hold to play longer or to hear the current loop
// through the candidate patch. the audition owns only its own key.
function audition(prepare, report, label) {
  const { session: s, audio } = editor
  const voice = auditionVoice(audio)
  const button = viewButton(
    label || 'Hear',
    (e) => {
      if (!e.detail) start(e)
    },
    label ? 'icon hear' : 'key hear',
    label ? symbol('headphones') : [symbol('right'), 'Hear']
  )
  button.title = (label || 'Hold to listen') + (s.kit && !s.scope ? ' · Shift for alternate' : '')
  const trial = {
    button,
    prepare,
    stop,
    hold,
    refresh,
    play: () => start(),
    leave,
    held: () => key
  }
  let release,
    dialog,
    key,
    previous,
    pointed,
    sounding = false,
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
    pointed?.button.removeAttribute('data-heard')
    if (pointed) pressed(pointed.tool, false)
    pointed = null
    pressed(button, false)
    voice.release()
    if (trial.loop?.playing === trial) trial.loop.select()
  }

  function stop() {
    if (!sounding) return
    leave()
    if (editor.session === s) audio.audition(null)
  }

  function start(event) {
    if (button.disabled || editor.session !== s) return
    if (event && sounding && duration) return stop()
    // carry a held key across destinations without releasing the patch
    // in between. a one-shot note can still own the key.
    const loop = trial.loop
    const active = !event && loop?.playing?.held() ? loop.playing : loop?.current
    const press = event || active?.held()
    try {
      if (active !== trial) {
        const candidate = prepare()
        if (!candidate) {
          if (!event) active?.stop()
          return
        }
        active?.leave()
        release = ownAudition(stop, trial.draw, { tapped: () => timeout != null, live: trial.live })
        sounding = true
        window.addEventListener('blur', stop)
        dialog = button.closest('dialog')
        dialog?.addEventListener('close', stop)
        pressed(button, true)
        duration = candidate.duration ?? candidate.listenMs
        voice.play(candidate, !!press?.shiftKey)
        trial.loop?.select(trial, voice.note())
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

  function refresh({ sustain = false } = {}) {
    if (!sounding) return
    const held = key || trial.loop?.current === trial
    if ((!held && !sustain) || button.disabled || editor.session !== s) return stop()
    try {
      const candidate = prepare()
      if (!candidate) return stop()
      if (sustain) voice.update(candidate)
      else voice.play(candidate, !!key?.shiftKey)
    } catch (error) {
      stop()
      report(error)
    }
  }

  function end(e) {
    // A browser can keep audio suspended until the first finger lifts.
    // Give that key its one-shot preview when the engine starts.
    const waking = e?.pointerType === 'touch' && voice.note() && !audio.running
    const inside =
      (!trial.loop && !waking) ||
      e?.type !== 'pointerup' ||
      button.contains(document.elementFromPoint(e.clientX, e.clientY))
    const tap = !e || (inside && (waking || e.timeStamp - pressedAt < holdTime))
    const old = previous
    previous = undefined
    pressedAt = undefined

    // a tap toggles the loop. a hold compares against the last selection.
    if (tap) {
      if (old === trial) stop()
      else if (!trial.loop || voice.note()) timeout = setTimeout(stop, duration ?? 1000)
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
    if (trial.follow) captureDrag(button, e)
    else button.setPointerCapture(e.pointerId)
    start(e)
  }
  button.onpointermove = (e) => {
    if (!trial.follow || !sounding || !button.hasPointerCapture(e.pointerId)) return
    const next = trial.follow(document.elementFromPoint(e.clientX, e.clientY))
    if (!next || pointed?.button === next.button) return
    try {
      if (pointed || next.tool !== button) voice.play(next.candidate(), e.shiftKey)
      pressed(pointed?.tool || button, false)
      pointed?.button.removeAttribute('data-heard')
      pointed = next
      pressed(next.tool, true)
      next.button.dataset.heard = ''
    } catch (error) {
      stop()
      report(error)
    }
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
