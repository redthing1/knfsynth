import { shapes } from '../../knf/patch/catalog.js'
import { frameCount } from '../../knf/patch/cycles.js'
import { ms, Parameter } from '../fabric/parameter.js'
import { contact } from './contact.js'
import { media } from './material.js'
import { address, constituents, read, spec, title } from './patch.js'
import { ranges } from './ranges.js'

// Remember only identities. Undo and model swaps can replace the whole pad.
export class StrokeFocus {
  fields = new Map()

  accepts(s, node, key) {
    return (
      node &&
      s.padFor(node)?.id === s.pad &&
      (spec(s.p, node, key) || shapes[node.kind]?.key === key)
    )
  }

  select(s, node, key) {
    if (!s.kit || !this.accepts(s, node, key)) return false
    const slot = s.active + s.partFor(node).id
    const current = this.fields.get(slot)
    if (current?.id === node.id && current.key === key) return false
    this.fields.set(slot, { id: node.id, key })
    return true
  }

  // Start with the first difference, then stay on a control even after rejoining.
  current(s) {
    const part = s.recentPart
    if (!part) return
    const saved = this.fields.get(s.active + part.id)
    if (saved) {
      const node = s.byId.get(saved.id)
      if (this.accepts(s, node, saved.key) && s.partFor(node) === part)
        return { node, key: saved.key }
    }
    const first = strokeGroups(s, s.padData, [part])[0]
    if (!first) return
    const { node, fields } = first
    this.select(s, node, fields[0].key)
    return { node, key: fields[0].key }
  }
}

// Keep signal order. A route belongs with its receiver, even for a shared source.
export function strokeGroups(s, pad, parts = s.p.parts) {
  const edits = new Map()
  for (const side of ['A', 'B']) {
    for (const path of Object.keys(s.p.local[pad.id + side] || {})) {
      const [id, key] = path.split('.')
      if (!edits.has(id)) edits.set(id, new Set())
      edits.get(id).add(key)
    }
  }

  if (!edits.size) return []
  const groups = []
  for (const part of parts) {
    if (part.pad !== pad.id) continue
    const routes = s.p.links.filter((l) => s.owners.get(l.to) === part)
    for (const node of [part, ...constituents(part), ...routes]) {
      const keys = edits.get(node.id)
      if (!keys) continue
      const fields = Object.keys(node)
        .filter((key) => keys.has(key))
        .map((key) => ({ key, name: (spec(s.p, node, key) || shapes[node.kind]).name }))
      groups.push({ part, node, name: title(s.p, node), fields })
    }
  }
  return groups
}

export function strokeValue(s, m, key, scope = '') {
  const value = read(s.p, m, key, scope)
  if (key === 'on') return value ? 'On' : 'Off'

  // A stroke can change the units or the names of a splitter's inputs.
  if (shapes[m.kind]?.key !== key)
    return new Parameter(s.parameterSettings(m, key, scope)).compact(value)

  if (key === 'asset') return media.rows.get(value.id)?.name || 'Recording'
  if (key === 'contacts') return value.length + ' · ' + ms(contact.total(value))
  if (key === 'cycles') return frameCount(value) + ' frames'
  if (key === 'partials') return value.points[0].levels.length + ' partials'
  if (key === 'points') return value.length + ' points'
  return s.has(m, key, scope) ? 'Custom' : 'Shared'
}

// Promoting one end of a split must leave the opposite end of each stroke intact.
function canShare(s, m, key, scope) {
  if (m.kind !== 'part' || !ranges.edges[key]) return true
  const value = read(s.p, m, key, scope)
  const [lo, hi] = ranges.limits(s, m, key, true)
  return value >= lo && value <= hi
}

export function strokeCommands(s, m, key, scope) {
  const pad = s.padFor(m)
  const scopes = [pad.id + 'A', pad.id + 'B']
  if (!scopes.some((id) => s.has(m, key, id))) return []

  const stroke = scope === scopes[0] ? pad.main : pad.alt
  const commands = []
  if (canShare(s, m, key, scope)) {
    const name = 'Use ' + stroke + ' for both'
    commands.push({
      name,
      hint: strokeValue(s, m, key, scope),
      action: () =>
        s.edit(name, (p) => {
          m[key] = read(p, m, key, scope)
          for (const id of scopes) delete p.local[id]?.[address(m, key)]
        })
    })
  }
  if (s.has(m, key, scope))
    commands.push({
      name: 'Restore ' + stroke + ' to shared',
      hint: strokeValue(s, m, key),
      action: () => s.clearLocal(m, key, scope)
    })
  return commands
}
