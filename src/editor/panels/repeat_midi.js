import { menu } from '../fabric/controls.js'
import { span, cmd } from '../fabric/elements.js'
import { openCommands, openMenu } from '../fabric/menu.js'
import { symbol } from '../fabric/symbols.js'
import { takeFor } from '../model/midi_take.js'
import { editor } from '../workspace/context.js'
import { choice } from '../workspace/controls.js'
import { live, motion } from '../workspace/live.js'
import { say } from '../workspace/messages.js'

async function save(m, take, cycle) {
  try {
    const title = [editor.session.p.name, m.name, 'ch ' + take.channel].join(' - ')
    await editor.host.files.saveMidi(take.file(cycle), cycle ? title + ' - cycle' : title)
  } catch (error) {
    say(error.message)
  }
}

function start(m, take) {
  if (!m.on) return say('Switch ' + m.name + ' on first')
  if (!editor.session.p.parts.some((part) => part.rule === m.id))
    return say('Choose a part to play first')
  take.begin()
}

function channel(anchor, m, take) {
  const items = editor.session.param(m, 'channel').options.slice(1)
  openMenu(anchor, 'MIDI channel', items, take.channel - 1, (index) => {
    take.channel = index + 1
    if (m.channel) editor.session.param(m, 'channel').set(take.channel)
  })
}

function exportItem(m, take, cycle = null) {
  // freeze the menu's selection while the next phrase plays.
  const notes = cycle ? cycle.notes : take.clip
  const changed = notes.some((n) => n.changed)
  const tail = cycle && notes.some((n) => n.end > cycle.span)
  const name = cycle ? 'Save last cycle' : 'Save MIDI'
  const count = notes.length + (notes.length === 1 ? ' hit' : ' hits')
  const title = [name, count, tail && 'tail', changed && 'pad triggers only'].filter(Boolean)
  return cmd(
    title.join(' · ') + '…',
    (anchor) => {
      if (!changed) return save(m, take, cycle)
      const choices = [
        cmd('Save without pitch shifts or stroke overrides', () => save(m, take, cycle)),
        cmd('Cancel', () => {})
      ]
      openCommands(anchor, 'Pad triggers only', choices)
    },
    'folder'
  )
}

function commands(m, take) {
  const list = []
  if (take.recording) {
    if (!take.closing) list.push(cmd('Stop capture', () => take.finish()))
    list.push(cmd('Cancel capture', () => take.cancel()))
    return list
  }

  if (!m.channel || !m.playback) list.push(cmd('Capture MIDI', () => start(m, take), 'note'))
  if (take.clip.length) list.push(exportItem(m, take))
  if (take.lastCycle) list.push(exportItem(m, take, take.lastCycle))
  else if (!m.channel || !m.playback)
    list.push(cmd('Save last cycle…', () => say('Hold through one complete cycle first'), 'folder'))

  const route = m.channel ? 0 : take.channel
  list.push(
    cmd(route ? 'Play from MIDI ' + route : 'Release MIDI ' + m.channel, () => {
      editor.session.edit(route ? 'Reserve MIDI ' + route : 'Release MIDI ' + m.channel, () => {
        m.channel = route
        m.playback = 1
      })
    })
  )
  list.push(cmd('Channel · ' + take.channel + '…', (anchor) => channel(anchor, m, take)))
  return list
}

function repeatMidi(m, keep) {
  const take = takeFor(editor.session, m)
  const source = choice(m, 'playback', { group: true })
  source.classList.add('repeat-source')
  const label = span('')
  const button = menu(
    'MIDI capture and playback',
    () => {
      const list = commands(m, take)
      return list.map((item) => ({
        ...item,
        action: (anchor) => {
          item.action(anchor)
          paint()
        }
      }))
    },
    label,
    'key repeat-midi'
  )
  button.append(symbol('down'))
  const paint = () => {
    if (m.channel) take.channel = m.channel
    let text = m.channel ? 'Ch ' + m.channel : 'MIDI'
    if (take.recording) text = take.closing ? 'Finishing' : 'REC ' + take.count
    if (text === label.textContent) return
    source.hidden = !m.channel
    keep.hidden = !!m.channel
    source.title = 'Compare printed notes with live steps · MIDI ' + m.channel + ' stays reserved'
    button.title = take.recording
      ? 'MIDI starts on the first hit · click to stop or cancel'
      : m.channel
        ? 'MIDI ' + m.channel + ' plays the selected parts · held keys still drive accents'
        : 'MIDI capture and playback'
    label.textContent = text
    button.classList.toggle('recording', take.recording)
    button.classList.toggle('receiving', !!m.channel)
  }
  paint()
  return [keep, source, motion(live(button, paint), paint)]
}

export { repeatMidi }
