import { div, row, short, span } from '../fabric/elements.js'
import { midi } from '../fabric/parameter.js'
import { repeat } from '../model/repeat.js'
import { get, editor } from '../workspace/context.js'
import { live, motion } from '../workspace/live.js'
import { say } from '../workspace/messages.js'

const pass = (m) => editor.session.state.passes.get(m.id)

function played(m) {
  const label = span('repeat-result')
  const notes = div('repeat-output')
  const source = (take) => get(take.pad)?.name || midi(take.root)
  let latest,
    preview,
    pointing = false

  const button = short('Keep one cycle of played pitches', 'Keep pitches', () => {
    const take = preview || repeat.capture(m, pass(m))
    if (take.reason) return say(take.reason)
    editor.session.edit('Keep played pitches', () => repeat.imprint(m, take))
    say('Play ' + source(take) + ' to hear the captured pitches')
  })

  const paint = () => {
    const heard = pass(m)
    latest = heard?.latest
    const take = preview || repeat.capture(m, heard)
    const receiving = m.channel && m.playback
    if (pointing && !take.reason && !m.channel) preview = take
    button.setAttribute('aria-disabled', !!take.reason)
    button.title =
      take.reason || 'Keep these pitches on ' + source(take) + ' · retain gates and accents'
    label.textContent = receiving ? 'MIDI in' : preview ? 'Play ' + source(take) : 'Played'
    label.title = label.textContent
    label.classList.toggle('preview', !!preview)
    notes.classList.toggle('preview', !!preview)

    for (const cell of notes.children) {
      const i = Number(cell.dataset.cell)
      cell.classList.toggle('earlier', !preview && !heard?.live?.[i])
      if (preview) {
        const offset = take.offsets[i]
        cell.textContent = offset === null ? '' : midi(take.root + offset)
        cell.title = cell.textContent
        continue
      }
      const recent = heard?.live?.[i] || heard?.complete?.[i]
      const chord = m.grid[i].action === 'hit' && recent ? recent : []
      const played = chord.map((note) => midi(note.key))
      cell.textContent =
        played.length > 1 ? played[0] + ' +' + (played.length - 1) : played.join('')
      cell.title = chord
        .map(({ root, key }) => (root === key ? midi(key) : midi(root) + ' → ' + midi(key)))
        .join(' · ')
    }
  }

  // the live row can span two chords. hold the exact complete pass
  // under the pointer while the next cycle plays.
  function show() {
    if (pointing) return
    pointing = true
    paint()
  }
  function hide() {
    pointing = false
    preview = null
    paint()
  }
  button.addEventListener('pointermove', show)
  button.addEventListener('pointerdown', show)
  button.addEventListener('pointerleave', hide)
  button.addEventListener('focus', show)
  button.addEventListener('blur', hide)
  motion(live(notes, paint), () => {
    if (!preview && latest !== pass(m)?.latest) paint()
  })
  return { button, label, notes }
}

// incoming MIDI is free of the step grid. list recent arrivals, newest first.
function arrivals(m) {
  const lane = div('repeat-input')
  lane.title = 'MIDI notes · newest first'
  let last
  const paint = () => {
    const incoming = pass(m)?.incoming
    const current = incoming?.[0].channel === m.channel ? incoming : []
    if (last === current[0]) return
    last = current[0]
    lane.replaceChildren(
      ...current.map((note) => {
        const name = get(note.pad)?.name || midi(note.key)
        const chip = row('', span('', name), span('', note.v))
        chip.title = name + ' · velocity ' + note.v + ' · MIDI ' + note.channel
        return chip
      })
    )
  }
  return motion(live(lane, paint), paint)
}

export { played, arrivals }
