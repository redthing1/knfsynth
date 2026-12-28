import { mark, pressed, short, textButton } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { setLoop } from '../panels/play.js'
import { editor } from '../workspace/context.js'
import { ownAudition } from '../workspace/audition.js'

// a preview borrows the transport. cancel restores the initial playing
// state, while accepting hands the playing clock to the new sound.
export function transport(close, accept) {
  const { session, audio, playing } = editor
  const release = ownAudition(close)
  const play = textButton('Play pattern', toggle)
  const original = short('Compare with original', 'Original', () => {
    comparing = !comparing
    listen()
  })
  let candidate, allowed
  let started = playing,
    comparing = false,
    finished = false,
    committing = false

  function controls() {
    pressed(play, editor.playing)
    const label = editor.playing ? 'Stop' : 'Play'
    play.replaceChildren(symbol(editor.playing ? 'stop' : 'right'), label)
    mark(play, label + ' pattern · Space')
  }

  function toggle() {
    if (!started) {
      started = true
      listen()
    }
    setLoop(!editor.playing)
    controls()
  }

  function listen() {
    original.disabled = !candidate
    pressed(original, comparing)
    accept.disabled = !allowed || comparing
    if (started) audio.audition(comparing ? null : candidate, { whole: true })
  }

  // the first deliberate visit can start the pattern. after Stop, browsing
  // stays quiet until the player explicitly asks for sound again.
  function start() {
    if (!started && (candidate || session.p).seq.events.length) toggle()
  }

  function select(next, canAccept, autoplay) {
    candidate = next
    allowed = canAccept
    comparing = false
    listen()
    if (autoplay && candidate) start()
  }

  function commit(apply) {
    committing = true
    try {
      apply()
      close()
    } finally {
      committing = false
    }
  }

  function finish() {
    if (finished) return
    finished = true
    release()
    if (committing || session !== editor.session) return
    audio.audition(null)
    if (editor.playing !== playing) setLoop(playing)
  }

  controls()
  return { play, original, toggle, start, select, finish, commit }
}
