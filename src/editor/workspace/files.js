import { midi } from '../fabric/parameter.js'
import { media } from '../model/material.js'
import { translate } from '../model/translate.js'
import { editor } from './context.js'
import { say } from './messages.js'
import { recall } from './recall.js'

let imported = 0

export function playAs(d) {
  const { session: s, view: v } = editor
  try {
    const key = 'draft-' + ++imported
    if (s.kit) {
      const a = translate.asVoice(s.p, d.id, false)
      const b = translate.asVoice(s.p, d.id, true)
      const second = d.id === s.pad && s.scope === 'B'
      editor.documents.load(key, { patch: a.patch, other: b.patch, key: d.note, second })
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
      editor.documents.load(key, { patch: p })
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

export async function openFile() {
  try {
    const file = await editor.host.files.open()
    if (!file) return
    const data = media.open(file)
    editor.documents.load('file-' + ++imported, data)
    say(editor.session.p.name + (data.other ? ' · A + B opened' : ' opened'))
  } catch (error) {
    say('Could not open · ' + error.message)
  }
}
