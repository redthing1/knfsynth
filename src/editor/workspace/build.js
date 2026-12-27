import { $ } from '../fabric/elements.js'
import { addPart as patchAddPart, addPad } from '../model/compose.js'
import { pastePad, nextKey } from '../model/transfer.js'
import { editor } from './context.js'
import { reveal } from './focus.js'
import { listen } from './listening.js'
import { open } from './navigation.js'
import { into } from './scroll.js'

function addPart(kind, bundle = null, share = false) {
  const s = editor.session
  const b = bundle
    ? s.pasteParts(bundle, share)
    : s.edit('Add part', (p) => s.localize(patchAddPart(p, kind, '', s.pad), s.pad))
  open(b.sources[0].id)
}

function choosePad(d) {
  const s = editor.session,
    v = editor.view
  s.select(d.id)
  v.part = s.group[0].id
  v.focus = s.group[0].sources[0].id
  v.kept = []
  v.slots = []
  v.event = null
  v.follow = {}
}

function createPad(kind, data, share = false) {
  function add(p) {
    if (data) return pastePad(p, data, share)
    const pad = addPad(p, 'Pad', nextKey(p))
    const tone = kind === 'osc' ? { shape: 0, width: 0 } : kind === 'noise' ? { tone: 12000 } : {}
    patchAddPart(p, kind, kind === 'noise' ? 'Noise' : 'Tone', pad.id, tone, {
      a: 0.3,
      d: 210,
      s: 0,
      level: -6
    })
    return pad
  }
  function select(pad) {
    listen('')
    choosePad(pad)
  }

  const d = editor.session.edit('Add pad', add, { select })
  reveal(editor.view.focus)
  into($('[data-pad="' + d.id + '"]'), $('.pads'))
  into($('[data-mix="' + d.id + '"]'), $('.mixer'))
}

export { addPart, choosePad, createPad }
