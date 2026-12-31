import { shapes } from '../../knf/patch/catalog.js'
import { same } from './changes.js'
import { pin } from './choices.js'
import { choice, destination } from './preview.js'
import { capture, shape } from './contact_group.js'
import { copy, field, lookup, partOf, snapshot, write } from './patch.js'
import { repeat } from './repeat.js'
import { axes } from './resonator.js'
import { strokeSettings } from './selection.js'
import { borrowWaves } from './table_borrow.js'

// Fit between the first hit and the end of the last tail. Spacing moves
// the starts alone. Stretch and part duration affect both hands equally.
function contacts(source, target, option) {
  if (option !== 'Fit time') return source
  const points = copy(source.contacts)
  const group = capture(
    points,
    points.map((_, i) => i)
  )
  const at = Math.min(...target.contacts.map((p) => p.at))
  const span = (rows, first) =>
    Math.max(...rows.map((p) => (p.at - first) * target.spacing + p.rise + p.decay))
  const factor = span(target.contacts, at) / span(points, group.at)
  shape(points, group, { at, span: group.span * factor })
  return { contacts: points }
}

function shell(source, target, option) {
  const modes = target.modes
  if (option === 'Level') return { modes: { ...modes, levels: source.modes.levels } }
  if (option === 'Tune')
    return {
      mode: source.mode,
      stretch: source.stretch,
      modes: { ...modes, cents: source.modes.cents }
    }
  if (option === 'Ring')
    return {
      damp: source.damp,
      modes: { ...modes, lengths: source.modes.lengths }
    }
  return source
}

export const drawings = {
  repeat: {
    name: 'rhythm',
    include: ['swing', 'length', 'accentLength'],
    options: ['Rhythm', 'Accents', 'Both'],
    combine: repeat.borrowRhythm
  },
  table: { name: 'waves', options: ['Waves', 'Level', 'Phase'], combine: borrowWaves },
  contact: { name: 'contacts', options: ['As drawn', 'Fit time'], combine: contacts },
  body: {
    name: 'shell',
    include: ['mode', 'stretch', 'damp'],
    options: ['All', ...axes],
    combine: shell
  }
}

function keys(kind) {
  return [shapes[kind].key, ...(drawings[kind].include || [])]
}

export function captureDrawing(p, source) {
  const { kind, id } = source
  const fields = keys(kind)
  const drawing = { kind, id }
  for (const key of fields) drawing[key] = source[key]
  const pad = partOf(p, id)?.pad
  const settings = strokeSettings(p, pad, (node, key) => node === id && fields.includes(key))
  return snapshot({ drawing, ...settings })
}

export function borrowDrawing(s, target, { drawing, strokes, strokeNames }, option) {
  const { kind } = target
  const scope = s.scopeFor(target)
  const part = s.owners.get(target.id)
  if (kind !== drawing.kind) throw Error('Choose a matching drawing')
  if (strokeNames && (!part?.pad || scope)) throw Error('Choose a stroke')

  const { name, combine } = drawings[kind]
  function take(side, local) {
    const fields = keys(kind)
    const source = Object.fromEntries(fields.map((k) => [k, field(drawing, k, strokes[side])]))
    const read = (k) => s.val(target, k, local)
    const before = Object.fromEntries(fields.map((k) => [k, read(k)]))
    if (kind === 'contact') before.spacing = read('spacing')
    const after = combine ? combine(source, before, option) : source
    return { scope: local, before, after }
  }

  const base = take('', scope)
  const sides = part?.pad && !scope ? ['A', 'B'].map((side) => take(side, part.pad + side)) : []
  const edits = [base, ...sides]
  const current = edits.every(({ before, after }) =>
    Object.entries(after).every(([key, value]) => same(before[key], value))
  )

  // Plan both strokes before changing the base. Fitting a drawing to Heel
  // must use Heel's original timing even if it inherits the shared contacts.
  function apply(p) {
    const m = lookup(p, target.id)
    for (const [key, value] of Object.entries(base.after)) pin(p, m, key, snapshot(value), scope)
    for (const { scope, after } of sides) {
      for (const [key, value] of Object.entries(after)) {
        if (!same(value, m[key])) write(p, m, key, snapshot(value), scope)
      }
    }
    return m
  }

  return {
    ...choice(s, part, 'Borrow ' + name, apply, destination(s, target)),
    current,
    option,
    pairs: sides.length ? sides : [base]
  }
}
