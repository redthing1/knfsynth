export function interruptTakes(session, say, reason) {
  session.state.passes.clear()
  for (const take of session.state.takes.values()) {
    if (take.recording) say('MIDI capture interrupted · ' + reason)
    take.interrupt()
  }
}

// restore the open sound without discarding undo when the host lifts virtual keys.
export function dismissPreview(editor, controls) {
  interruptTakes(editor.session, controls.say, 'editor was hidden')
  controls.endAudition()
  controls.peek(false)
  controls.clearKeys()
  controls.setLoop(false)
  controls.setSolo('')
  controls.pressure.set(0, true)
  controls.wheel.set(0, true)
  editor.audio.bend(0)
}
