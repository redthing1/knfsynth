import { math } from '../../../host/wasm/module.js'
import { fields, limits } from '../../../knf/patch/catalog.js'
import { contact } from '../../model/contact.js'
import { clamp } from '../../model/patch.js'
import {
  editor,
  contactSelection,
  val,
  signal,
  part,
  soundingPitch
} from '../../workspace/context.js'
import { followSelection } from '../../workspace/listening.js'
import { refresh } from '../../workspace/live.js'
import { ask } from '../../workspace/messages.js'

const points = (m) => val(m, 'contacts')
const index = (m) => contactSelection(m).i
const current = (m) => points(m)[index(m)]
const name = (m, i = index(m)) => contact.name(points(m)[i], i)

function select(m, i) {
  const view = contactSelection(m)
  view.i = clamp(i, 0, points(m).length - 1)
  followSelection(m, 'contact')
  refresh()
}

function change(m, title, i, action) {
  editor.session.edit(title, () => editor.session.reshape(m, action), {
    select: () => {
      contactSelection(m).i = i
    }
  })
}

function add(m, kind, at) {
  if (points(m).length >= limits.contacts) return
  const i = index(m)
  const title = kind === 'copy' ? 'Duplicate contact' : kind === 'tap' ? 'Add tap' : 'Add band'
  change(m, title, i + 1, (x) => contact.add(x, i, kind, at))
}

function remove(m) {
  const i = index(m)
  const n = points(m).length
  if (n > 1) change(m, 'Remove contact', Math.min(n - 2, i), (x) => x.splice(i, 1))
}

function rename(m) {
  const i = index(m)
  ask('Contact name', name(m), (text) => change(m, 'Rename contact', i, (x) => (x[i].name = text)))
}

// an intrinsic drawing stays in ms and Hz while the whole stroke is
// transposed or stretched. the overview follows the performed note.
function measure(m, point) {
  return math.contact({}, point, 60, 100, editor.audio.sampleRate || 48000)
}

function performance(m, info) {
  const s = editor.session
  if (info?.scope && s.p.local[info.scope]?.[m.id + '.contacts'] && !s.local) info = null
  const b = part(m.id)
  const model = {}
  for (const key of fields.contact) model[key] = signal(m, key, info?.controls)
  const duration = signal(b.amp, 'duration', info?.controls)
  const pitch = soundingPitch(b, info)
  return { model, pitch, duration, rate: editor.audio.sampleRate || 48000 }
}

export { points, index, current, name, select, add, remove, rename, measure, performance }
