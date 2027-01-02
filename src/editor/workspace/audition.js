import { pressed, textButton as viewButton } from '../fabric/elements.js'
import { captureDrag, holdTime } from '../fabric/input.js'
import { symbol } from '../fabric/symbols.js'
import { inputPath } from '../model/receive.js'
import { padVelocity } from '../model/velocity.js'
import { ranges } from '../model/ranges.js'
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
  if (current?.live) return current.frame?.(info) ?? info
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

function auditionVelocity(pad, alt) {
  return pad ? padVelocity(pad, alt) : alt ? 52 : editor.view.rangeVel
}

function previewNotes(candidate, alt) {
  const { pad, key = pad?.key ?? editor.view.note } = candidate
  const velocity = candidate.strikeVelocity ?? auditionVelocity(pad, alt)
  const notes = ranges.preview(candidate, key, velocity, alt)
  return notes.map((note) => ({ ...note, alt, whenIdle: true }))
}

// keep preview keys out of recording and let live input take precedence.
let testKey = 0
function playNotes(audio, notes) {
  for (const note of notes) {
    note.id ??= 'tune' + ++testKey
    audio.hit(note)
  }
  return {
    pad: notes[0]?.pad,
    release(cut) {
      for (const note of notes) audio.off(note.id, cut)
    }
  }
}

function testNotes(notes) {
  const { audio } = editor
  if (!editor.playing && !audio.info?.playing) return playNotes(audio, notes)
}

export function auditionHit(chord) {
  const notes = chord.map(({ key, v, pad, alt, rule, step }) => ({
    key,
    v,
    pad,
    alt,
    preview: rule,
    repeatStep: step + 1,
    whenIdle: true
  }))
  return testNotes(notes)
}

export function auditionKey(m, { key = editor.view.note, path, strikeVelocity } = {}) {
  const s = editor.session
  const owner = part(m.id)
  const pad = m.kind === 'pad' ? m : get(owner?.pad || s.pad)
  const alt = s.scope === 'B'
  path ??= inputPath(s, m)
  const target = {
    patch: s.p,
    pad,
    path,
    strikeVelocity,
    key: pad?.key ?? key,
    parts: owner ? [owner] : []
  }
  return testNotes(previewNotes(target, alt))
}

export function hearPitch(m) {
  const key = auditionKey(m, { key: referenceKey })
  if (key) setTimeout(() => key.release(), key.pad ? 172 : 420)
}

export function playingPad(patch, pad = '') {
  return editor.playing && patch.seq.events.some((e) => e.pad === pad)
}

// Borrow the performance when possible. Release only our own keys.
export function auditionVoice(audio) {
  let keys
  function release() {
    keys?.release(true)
    keys = undefined
  }
  function update({ patch, monitor, band, index, solo, duration, frame }) {
    if (current) current.frame = frame
    audio.audition(patch, { monitor, band, index, solo, whole: !!duration })
  }
  function play(candidate, shiftKey) {
    const { patch, pad, scope, duration } = candidate
    release()
    update(candidate)
    if (playingPad(patch, pad?.id)) return
    const alt = pad && scope ? scope === 'B' : shiftKey
    const notes = previewNotes(candidate, alt)
    notes[0].id = 'audition'
    if (duration) {
      for (const note of notes) {
        note.whenIdle = false
        note.v = 127
      }
    }
    keys = playNotes(audio, notes)
  }
  return { play, update, release, note: () => !!keys }
}

export function listening(select) {
  return {
    // The original button keeps pointer capture throughout a slide.
    get heard() {
      return this.playing?.target || this.current?.button
    },
    moved: select,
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
function audition(prepare, report, label, face) {
  const { session: s, audio } = editor
  const voice = auditionVoice(audio)
  const button = viewButton(
    label || 'Hear',
    (e) => {
      if (!e.detail) start(e)
    },
    face?.style ?? (label ? 'icon hear' : 'key hear'),
    face?.text ?? (label ? symbol('headphones') : [symbol('right'), 'Hear'])
  )
  button.title =
    (label || 'Hold to listen') + (s.kit && !s.scope ? ' · Shift-click for alternate' : '')
  const trial = {
    button,
    prepare,
    stop,
    hold,
    refresh,
    play: () => start(),
    leave,
    held: () => key,
    get target() {
      return pointed?.tool
    }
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

  function expire() {
    clearTimeout(timeout)
    timeout = setTimeout(stop, duration ?? 1000)
  }

  function refresh({ sustain = false } = {}) {
    if (!sounding) return
    const held = key || trial.loop?.current === trial
    if ((!held && !sustain) || button.disabled || editor.session !== s) return stop()
    try {
      const candidate = prepare()
      if (!candidate) return stop()
      if (sustain) {
        voice.update(candidate)
        // keep the same attack through a slow drag. explicit audition
        // lengths still end with the gesture they demonstrate.
        if (timeout && !duration) expire()
      } else voice.play(candidate, !!key?.shiftKey)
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
      else if (!trial.loop || voice.note()) expire()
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
      trial.loop?.moved?.()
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
