import { math } from '../../../host/wasm/module.js'
import { fields, limits } from '../../../knf/patch/catalog.js'
import { $$ } from '../../fabric/elements.js'
import { contact } from '../../model/contact.js'
import { anchor, spaceRidges } from '../../model/contact_surface.js'
import {
  editor,
  contactSelection,
  val,
  signal,
  part,
  soundingPitch
} from '../../workspace/context.js'
import { listenAcross } from '../../workspace/listen_path.js'
import { followSelection } from '../../workspace/listening.js'
import { refresh } from '../../workspace/live.js'
import { openDrawing } from '../../workspace/navigation.js'
import { ask } from '../../workspace/messages.js'

const points = (m) => val(m, 'contacts')
export const raking = (m) => val(m, 'clock') === 1

export const grain = (m) => ({ seed: val(m, 'seed'), texture: val(m, 'texture') })

export const contactDials = (big) => [
  ...(big ? ['pitch', 'track'] : ['pitch']),
  'spacing',
  'seek',
  'stretch',
  'touch'
]

const index = (m) => contactSelection(m).i
const selected = (m) => contactSelection(m).indices
const current = (m) => points(m)[index(m)]
const name = (m, i = index(m)) => contact.name(points(m)[i], i)

export function nearestHit(rows, x) {
  let best = Infinity,
    index = 0
  for (const [i, row] of rows.entries()) {
    const distance = Math.abs(x - row.start)
    if (distance < best) {
      best = distance
      index = i
    }
  }
  return index
}

// Keep short grains visible, including a reversal between two display frames.
export function grainLights(plot, take) {
  const flash = plot.trace('grain-lights')
  const until = new Float64Array(limits.contacts)
  let last = 0
  return (info, rows) => {
    const now = info?.seconds ?? -1
    if (now < last) until.fill(0)
    last = now
    const mask = info?.grainHits?.[take.id] ?? 0
    let active = ''
    for (let i = 0; i < rows.length && now >= 0; ++i) {
      if (mask & (1 << i)) until[i] = now + 0.09
      if (until[i] > now) active += rows[i].mark
    }
    flash(active)
  }
}

export function editContact(m, i, through) {
  select(m, i)
  if (through) contactSelection(m).through = through.id
  openDrawing(m)
}

export function listenContacts(node, m, receiver, at, position) {
  listenAcross(node, receiver, 'contact', {
    hand: m.id,
    accept: editor.view.drawingId === m.id ? undefined : (i) => editContact(m, i, receiver),
    at,
    order() {
      const rows = [...points(m).keys()]
      return position ? rows.sort((a, b) => position(a) - position(b)) : rows
    },
    current: () => index(m),
    select: (k) => {
      if (k !== index(m) || selected(m).length > 1) select(m, k)
    },
    keepGroup() {
      if (selected(m).length === 1) return
      const saved = { ...contactSelection(m) }
      return () => {
        Object.assign(contactSelection(m), saved)
        followSelection(m, 'contact')
        refresh()
      }
    }
  })
}

function choose(m, i, mode) {
  const view = contactSelection(m)
  Object.assign(view, contact.select(view, points(m).length, i, mode))
}

function select(m, i, mode) {
  if (editor.session.pending) return
  choose(m, i, mode)
  followSelection(m, 'contact')
  refresh()
}

// ignore tiny movements across the intended axis. dragging for gain
// should not detune a group or stagger a simultaneous attack.
export function travel(q, held) {
  const x = Math.abs(q.dx * q.w)
  const y = Math.abs(q.dy * q.h)
  if (!held.moved && Math.hypot(x, y) < 2) return
  held.moved = true
  const { dx, dy } = q.travel()
  return {
    dx: x < Math.min(4, 0.2 * y) ? 0 : dx,
    dy: y < Math.min(4, 0.2 * x) ? 0 : dy
  }
}

function change(m, title, action, after) {
  editor.session.edit(title, () => editor.session.reshape(m, action), {
    select: after
  })
}

export function applyContacts(m, plan) {
  const indices = plan.selection
  const i = indices.at(-1)
  plan.commit(() => {
    Object.assign(contactSelection(m), { indices, anchor: indices[0], i, zoom: 1, offset: 0 })
  })
  // keep the new selection ready for keyboard edits after the lanes rebuild.
  $$('#editors .contact-name')[i]?.focus({ preventScroll: true })
}

function add(m, kind, at) {
  const indices = selected(m)
  const count = kind === 'copy' ? indices.length : 1
  if (points(m).length + count > limits.contacts) return
  const i = indices.at(-1)
  const title = kind === 'copy' ? 'Duplicate contacts' : kind === 'tap' ? 'Add tap' : 'Add band'
  change(
    m,
    title,
    (x) => (raking(m) ? contact.addRidge : contact.add)(x, i, kind, at, indices),
    () => {
      choose(m, i + 1)
      if (count > 1) choose(m, i + count, 'range')
    }
  )
}

function remove(m) {
  const indices = selected(m)
  const left = points(m).length - indices.length
  if (!left) return
  change(
    m,
    'Remove contacts',
    (x) => {
      if (raking(m)) anchor(x)
      for (const i of [...indices].reverse()) x.splice(i, 1)
    },
    () => choose(m, Math.min(left - 1, indices[0]))
  )
}

export function distribute(m) {
  change(m, 'Space contacts evenly', (x) => spaceRidges(x, selected(m)))
}

export function followTiming(m) {
  change(m, 'Use timed spacing', (x) => {
    for (const i of selected(m)) delete x[i].place
  })
}

function invert(m) {
  editor.session.reshape(m, (x) => {
    for (const i of selected(m)) x[i].level *= -1
  })
}

function rename(m) {
  const i = index(m)
  ask('Contact name', name(m), (text) => change(m, 'Rename contact', (x) => (x[i].name = text)))
}

// an intrinsic drawing stays in ms and Hz while the whole stroke is
// transposed or stretched. the overview follows the performed note.
function measure(m, point) {
  return math.contact({}, point, 60, 100, editor.audio.sampleRate || 48000)
}

export function contactShapes(m, { model, pitch, duration, rate }) {
  return points(m).map((p) => math.contact(model, p, pitch, duration, rate))
}

export function performedContacts(m, draw) {
  let last
  return (info) => {
    const controls = performance(m, info)
    const key = JSON.stringify(controls)
    if (info && key === last) return
    last = key
    draw(contactShapes(m, controls))
  }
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

export {
  points,
  index,
  selected,
  current,
  name,
  select,
  add,
  remove,
  invert,
  rename,
  measure,
  performance
}
