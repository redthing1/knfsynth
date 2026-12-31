import { div, mark, row, short, span } from '../fabric/elements.js'
import { entry, valueMenu } from '../fabric/input.js'
import { onContext } from '../fabric/menu.js'
import { midi } from '../fabric/parameter.js'
import { partEnabled } from '../model/patch.js'
import { repeat } from '../model/repeat.js'
import { auditionHit } from '../workspace/audition.js'
import { get, editor } from '../workspace/context.js'
import { listenOnHold } from '../workspace/listening.js'
import { listenLabel } from '../workspace/listen_path.js'
import { live, motion } from '../workspace/live.js'
import { say } from '../workspace/messages.js'
import { cells, startHere } from './repeat_lanes.js'

const pass = (m) => editor.session.state.passes.get(m.id)

function describe({ pad, alt, root, key, v }) {
  const drum = get(pad)
  const name = drum ? drum.name + ' · ' + (alt ? drum.alt : drum.main) + ' · ' : ''
  const pitch = root === key ? midi(key) : midi(root) + ' → ' + midi(key)
  return name + pitch + ' · velocity ' + v
}

function showAttack(cell, chord, accents) {
  const first = chord?.[0]
  cell.chord = chord
  cell.disabled = !first || !accents[first.accent]
  if (!first) {
    cell.firstChild.textContent = cell.lastChild.textContent = ''
    return mark(cell, '')
  }

  const drum = get(first.pad)
  const from = first.root === first.key ? '' : midi(first.root) + ' →'
  const note = drum ? (first.alt ? drum.alt : drum.main) : midi(first.key)
  cell.firstChild.textContent = drum ? drum.name + ' ·' : from
  cell.lastChild.textContent = chord.length > 1 ? note + ' +' + (chord.length - 1) : note
  const velocity = Math.max(...chord.map((n) => n.v))
  cell.style.setProperty('--velocity', velocity / 127)
  const hint = cell.disabled
    ? ''
    : ' · Edit accent ' + (first.accent + 1) + ' · Hold to hear · Shift for all'
  mark(cell, chord.map(describe).join(' · ') + hint)
}

function receives(part, { pad, alt }) {
  if (part.pad !== pad) return false
  const scope = pad && pad + (alt ? 'B' : 'A')
  return partEnabled(part, editor.session.p.local[scope])
}

function played(m, targets, hits) {
  const label = span('repeat-result')
  const notes = div('repeat-output')
  const source = (take) => get(take.pad)?.name || midi(take.root)
  let latest,
    preview,
    accents,
    inspecting,
    pointing = false

  // inspect the actual attack, even as the next pass reaches the same note
  // with a different accent. use the existing accent control for the edit.
  function inspect(cell, update = false) {
    if (cell?.disabled || (inspecting === cell && !update)) return
    inspecting?.classList.remove('traced')
    inspecting = cell
    inspecting?.classList.add('traced')
    const chord = cell?.chord || []
    const index = chord[0]?.accent
    label.textContent = cell ? 'Accent ' + (index + 1) : 'Played'
    label.title = label.textContent
    for (const bar of accents.lane.children) {
      bar.classList.toggle('traced', Number(bar.dataset.cell) === index)
    }
    for (const target of targets.children) {
      const part = get(target.dataset.assign)
      const hit = part?.rule === m.id && chord.some((note) => receives(part, note))
      target.classList.toggle('traced', hit)
    }
  }

  function makeCell(step) {
    const index = () => cell.chord[0].accent
    const edit = () => entry(cell, accents.params[index()])
    const cell = short('', [span('repeat-from'), span('')], edit, 'flat')
    listenOnHold(listenLabel(cell, m))
    hits?.drop(cell, step)
    cell.dataset.band = 'step'
    cell.listenAt = () => {
      const play = () => auditionHit(cell.chord)
      const select = () => inspect(cell)
      return {
        value: step,
        play,
        select,
        accept: edit,
        before: { band: '', detail: { play, select } }
      }
    }
    cell.setAttribute('aria-haspopup', 'dialog')
    onContext(cell, (_, point) => {
      const i = index()
      const choices = hits?.commands(cell, step) || []
      choices.push(...startHere(m, 'accents', i))
      return valueMenu(cell, choices, point, accents.params[i])
    })
    cell.onfocus = cell.onpointerdown = () => inspect(cell)
    cell.onpointerenter = cell.onpointermove = (e) => {
      if (!e.buttons) inspect(cell)
    }
    cell.onblur = cell.onpointerleave = () => {
      if (inspecting !== cell) return
      inspect()
      paint()
    }
    return cell
  }

  function fill(length, width, lane) {
    inspect()
    accents = lane
    notes.replaceChildren()
    cells(notes, length, width, makeCell)
    notes.index = null
  }

  const button = short('Keep one cycle of played pitches', 'Keep pitches', () => {
    const take = preview || repeat.capture(m, pass(m))
    if (take.reason) return say(take.reason)
    editor.session.edit('Keep played pitches', () => repeat.imprint(m, take))
    say('Play ' + source(take) + ' to hear the captured pitches')
  })

  const paint = () => {
    const heard = pass(m)
    const moving = latest !== heard?.latest
    latest = heard?.latest
    const take = preview || repeat.capture(m, heard)
    const receiving = m.channel && m.playback
    if (pointing && !take.reason && !m.channel) preview = take
    button.setAttribute('aria-disabled', !!take.reason)
    button.title =
      take.reason || 'Keep these pitches on ' + source(take) + ' · retain gates and accents'
    if (receiving || preview) inspect()
    if (!inspecting) {
      label.textContent = receiving ? 'MIDI in' : preview ? 'Play ' + source(take) : 'Played'
      label.title = label.textContent
    }
    label.classList.toggle('preview', !!preview)
    notes.classList.toggle('preview', !!preview)

    for (const cell of notes.children) {
      // a held listen follows the next attack and its actual accent. ordinary
      // hover keeps the last one still long enough to edit it.
      if (cell === inspecting && !cell.hasAttribute('data-heard')) continue
      const i = Number(cell.dataset.cell)
      cell.classList.toggle('earlier', !preview && !heard?.live?.[i])
      if (preview) {
        const offset = take.offsets[i]
        cell.disabled = true
        cell.chord = null
        cell.firstChild.textContent = ''
        cell.lastChild.textContent = offset === null ? '' : midi(take.root + offset)
        mark(cell, cell.textContent)
        continue
      }
      const recent = heard?.live?.[i] || heard?.complete?.[i]
      const chord = m.grid[i].action === 'hit' ? recent : null
      if (moving && chord && chord === cell.chord && latest?.step !== i) continue
      showAttack(cell, chord, accents.params)
      if (cell === inspecting) inspect(cell.disabled ? null : cell, true)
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
  return { button, label, notes, fill }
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
