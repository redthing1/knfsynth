import { midi } from '../fabric/parameter.js'
import { media } from '../model/material.js'
import { translate } from '../model/translate.js'
import { openTake } from './capture.js'
import { editor } from './context.js'
import { say } from './messages.js'
import { recall } from './recall.js'

export function playAs(d) {
  const { session: s, view: v } = editor
  try {
    if (s.kit) {
      const a = translate.asVoice(s.p, d.id, false)
      const b = translate.asVoice(s.p, d.id, true)
      const second = d.id === s.pad && s.scope === 'B'
      editor.documents.create({ patch: a.patch, other: b.patch, key: d.note, second })
      say(
        'A · ' +
          d.main +
          '     B · ' +
          d.alt +
          '     Root · ' +
          midi(d.note) +
          (a.limited || b.limited ? '     Pad trim limited' : '')
      )
    } else {
      const p = translate.asDrum(s.p, v.note)
      editor.documents.create({ patch: p })
      say('Drum · ' + midi(v.note) + '     Hit and Alt start together')
    }
  } catch (e) {
    say(e.message)
  }
}

export async function save(both = false) {
  const { session: s, view: v } = editor
  try {
    const data = both ? media.comparison(s, recall.capture(s, v, editor.layout)) : media.pack(s.p)
    await editor.host.files.save(data, s.p.name + (both ? ' AB' : ''))
  } catch (error) {
    say('Could not save · ' + error.message)
  }
}

export async function openFile(dropped) {
  try {
    const file = await editor.host.files.open(dropped)
    if (!file) return
    editor.documents.openFile(file)
    say('Opened · ' + editor.session.p.name)
  } catch (error) {
    say('Could not open · ' + error.message)
  }
}

export function installFileDrop(target) {
  const offered = (data) => data?.types?.includes('Files') || data?.types?.includes('text/uri-list')
  const accept = (e) => {
    if (!offered(e.dataTransfer)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }
  target.addEventListener('dragenter', accept)
  target.addEventListener('dragover', accept)
  // Let sample and wavetable targets consume audio first. Patch files
  // bubble through to the same device and document checks as Open.
  target.addEventListener('drop', (e) => {
    if (e.defaultPrevented) return
    const data = e.dataTransfer
    const file = editor.host.files.droppedFile(data)
    if (!file && !offered(data)) return
    e.preventDefault()
    if (!file) return say('Could not read the drop · use Open patch…')
    if (editor.host.files.isPatch(file)) return openFile(file)
    openTake(file, e.target.closest?.('[data-module]')?.dataset.module)
  })
}
