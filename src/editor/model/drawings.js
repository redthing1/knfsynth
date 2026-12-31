import { shapes } from '../../knf/patch/catalog.js'
import { choice, destination, pin } from './choices.js'
import { address, copy, lookup, partOf, snapshot, write } from './patch.js'
import { strokeSettings } from './selection.js'

// The receiving player keeps its tuning, touch, clock and signal path.
// Eight rings describe a shell relative to its geometry and damping.
export const drawings = {
  contact: { name: 'contacts' },
  body: { name: 'shell', include: ['mode', 'stretch', 'damp'] }
}

function fields(kind) {
  return [shapes[kind].key, ...(drawings[kind].include || [])]
}

export function captureDrawing(p, source) {
  const { kind, id } = source
  const keys = fields(kind)
  const drawing = { kind, id }
  for (const key of keys) drawing[key] = source[key]
  const pad = partOf(p, id)?.pad
  const settings = strokeSettings(p, pad, (node, key) => node === id && keys.includes(key))
  return snapshot({ drawing, ...settings })
}

export function borrowDrawing(s, target, { drawing, strokes, strokeNames }) {
  const { kind } = target
  const scope = s.scopeFor(target)
  const part = s.owners.get(target.id)
  if (kind !== drawing.kind) throw Error('Choose a matching drawing')
  if (strokeNames && (!part?.pad || scope)) throw Error('Choose a stroke')

  function apply(p) {
    const m = lookup(p, target.id)
    for (const key of fields(kind)) {
      pin(p, m, key, copy(drawing[key]), scope)
      for (const [side, values] of Object.entries(strokes)) {
        const value = values[address(drawing, key)]
        if (value != null) write(p, m, key, copy(value), part.pad + side)
      }
    }
    return m
  }
  return choice(s, part, 'Borrow ' + drawings[kind].name, apply, destination(s, target))
}
