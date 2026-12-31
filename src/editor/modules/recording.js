import { span, cmd } from '../fabric/elements.js'
import { wavePath } from '../fabric/plot.js'
import { symbol } from '../fabric/symbols.js'
import { drawingChoice } from '../model/choices.js'
import { media } from '../model/material.js'
import { audioDrop, openAudio } from '../workspace/audio_file.js'
import { acceptChoice } from '../workspace/audition.js'
import { val, editor } from '../workspace/context.js'
import { live } from '../workspace/live.js'
import { compareItems } from '../workspace/model_comparison.js'
import { moduleItem, moduleMenu } from '../workspace/module_items.js'

const { frames, rows } = media
const current = (m) => val(m, 'asset').id
export const recordingFor = (m) => frames.get(current(m))
export const dropRecording = (node, m) => audioDrop(node, (file) => read(m, replace(m), null, file))

function replace(m) {
  return (id) => {
    const changes = current(m) === id ? {} : { asset: { id } }
    return drawingChoice(editor.session, m, 'Change recording', changes).choice
  }
}

function read(m, choose, accepted, file) {
  return openAudio(m, file, ({ data, title }) =>
    acceptChoice(() => choose(media.fromBuffer(data, title)), accepted)
  )
}

const outlines = new WeakMap()
export function outline(frame) {
  if (outlines.has(frame)) return outlines.get(frame)
  const path = wavePath(frame.samples, true)
  outlines.set(frame, path)
  return path
}

export function recordingItems(m, choose, accepted, selected) {
  const counts = new Map()
  for (const { name } of rows.values()) counts.set(name, (counts.get(name) ?? 0) + 1)
  const items = [cmd('Open audio…', () => read(m, choose, accepted), 'folder')]
  for (const { id, name } of rows.values()) {
    const label = counts.get(name) > 1 ? name + ' · ' + id : name
    const item = moduleItem(label, choose(id), accepted)
    if (id === selected) item.current = true
    items.push(item)
  }
  return compareItems(items)
}

export function recordingMenu(m) {
  const select = moduleMenu(
    'Replace recording',
    () => recordingItems(m, replace(m), null, current(m)),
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
