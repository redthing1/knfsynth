import { menu } from '../fabric/controls.js'
import { span, cmd } from '../fabric/elements.js'
import { wavePath } from '../fabric/plot.js'
import { symbol } from '../fabric/symbols.js'
import { media } from '../model/material.js'
import { val, editor } from '../workspace/context.js'
import { live } from '../workspace/live.js'
import { audioDrop, openAudio } from '../workspace/audio_file.js'
import { say } from '../workspace/messages.js'

const { frames, rows } = media
const current = (m) => val(m, 'asset').id
export const recordingFor = (m) => frames.get(current(m))
export const dropRecording = (node, m) => audioDrop(node, (file) => read(m, file))

function change(m, id) {
  if (id === current(m)) return
  const s = editor.session
  try {
    s.edit('Change recording', () => s.reshape(m, (asset) => (asset.id = id)))
  } catch (e) {
    say(e.message)
  }
}
function read(m, file) {
  return openAudio(m, file, ({ data, title }) => change(m, media.fromBuffer(data, title)))
}

const outlines = new WeakMap()
export function outline(frame) {
  if (outlines.has(frame)) return outlines.get(frame)
  const path = wavePath(frame.samples, true)
  outlines.set(frame, path)
  return path
}

export function recordingMenu(m) {
  const chooseFile = cmd('Open audio…', () => read(m), 'folder')
  const select = menu(
    'Replace recording',
    () => {
      const recordings = Array.from(rows.values())
      const counts = new Map()
      for (const { name } of recordings) counts.set(name, (counts.get(name) ?? 0) + 1)
      return [
        chooseFile,
        ...recordings.map(({ id, name }) => {
          const label = counts.get(name) > 1 ? name + ' · ' + id : name
          return cmd(label, () => change(m, id), current(m) === id ? 'check' : '')
        })
      ]
    },
    '…',
    'key recording-select'
  )
  live(select, (n) => {
    const { name } = rows.get(current(m))
    n.replaceChildren(span('', name), symbol('down'))
    n.title = name + ' · Replace recording'
    n.classList.toggle('own', editor.session.has(m, 'asset'))
  })
  return select
}
