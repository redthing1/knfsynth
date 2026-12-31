import { all } from '../editor/model/patch.js'
import {
  contactMask,
  nodeIds,
  fields,
  shapes,
  limits,
  sourceTaps,
  effectTaps
} from '../knf/patch/catalog.js'

const shape = Object.fromEntries(Object.entries(shapes).map(([kind, info]) => [kind, info.key]))

const id = (key) => (!key ? 0 : (nodeIds[key] ?? Number(key.slice(1))))

function commands() {
  const types = new Map()

  const scope = (local) => (!local ? 0 : local.endsWith('B') ? 2 : 1)

  function index(patch) {
    types.clear()
    for (const node of all(patch)) types.set(node.id, node.kind)
  }

  function edit(change) {
    const kind = types.get(change.id)
    if (!kind) return null
    const { key, value } = change
    const target = id(change.id)
    const local = scope(change.scope)
    if (kind === 'event' && key === 'holds') {
      const entries = Object.entries(value).flatMap(([mod, v]) => [id(mod), v])
      return { target, holds: entries }
    }
    if (key === shape[kind]) {
      return { target, local, kind, drawing: value ?? null }
    }
    const index = fields[kind].indexOf(key)
    return index < 0 ? null : { target, local, index, value }
  }

  const down = new Map()
  let serial = 1_500_000_000
  function message(m) {
    switch (m.type) {
      case 'program': {
        if (m.restart) down.clear()
        index(m.patch)
        const phases = Object.entries(m.phases ?? {}).flatMap(([to, from]) => [id(to), id(from)])
        return {
          type: m.type,
          patch: m.patch,
          phases,
          restart: !!m.restart,
          solo: id(m.solo),
          revision: m.revision ?? 0
        }
      }
      case 'phrase': {
        index(m.patch)
        const { steps, events } = m.patch.seq
        return { type: m.type, data: { steps, events } }
      }
      case 'panel':
        return { type: m.type, changes: m.changes.map(edit).filter(Boolean) }
      case 'focus':
        return { type: m.type, pad: id(m.pad), first: id(m.first), last: id(m.last) }
      case 'listen':
        if (m.cycle) return { type: m.type, id: id(m.id), cycle: m.cycle }
        if (m.band === 'frequency' || m.band === 'frequencyIn')
          return {
            type: m.type,
            id: id(m.id),
            outlet: m.band === 'frequencyIn' ? limits.inputTap : 0,
            frequency: m.index
          }
        if (m.band === 'input') return { type: m.type, id: id(m.id), outlet: limits.inputTap }
        if (effectTaps[types.get(m.id)])
          return {
            type: m.type,
            id: id(m.id),
            outlet: 1 + effectTaps[types.get(m.id)].indexOf(m.band)
          }
        if (m.band === 'modeB')
          return { type: m.type, id: id(m.id), outlet: limits.modes + 3 + (m.index ?? 0) }
        if (m.band === 'bodyA' || m.band === 'bodyB')
          return { type: m.type, id: id(m.id), outlet: limits.modes + (m.band === 'bodyA' ? 1 : 2) }
        if (m.band === 'band' || m.band === 'rest' || m.band === 'divided')
          return { type: m.type, id: id(m.id), outlet: sourceTaps[m.band] }
        if (m.band === 'harmonic')
          return { type: m.type, id: id(m.id), outlet: sourceTaps.harmonic + m.index }
        if (m.band === 'member')
          return { type: m.type, id: id(m.id), outlet: sourceTaps.member + m.index }
        if (m.band === 'peak') {
          const steps = Math.max(1, Math.round(m.index * sourceTaps.peakSteps))
          return { type: m.type, id: id(m.id), outlet: sourceTaps.peak + steps }
        }
        if (m.band === 'partial') return { type: m.type, id: id(m.id), outlet: 2 + m.index }
        if (m.band === 'contact' || m.band === 'strike') {
          const selected = Array.isArray(m.index) ? m.index : [m.index ?? 0]
          const input = m.band === 'strike' ? limits.inputTap : 0
          return { type: m.type, id: id(m.id), outlet: input | contactMask(selected) }
        }
        return {
          type: m.type,
          id: id(m.id),
          outlet: ['frame', 'mode', 'stack', 'step'].includes(m.band) ? 1 + (m.index ?? 0) : 0
        }
      case 'solo':
        return { type: m.type, id: id(m.id) }
      case 'comparePower':
        return { type: m.type, id: id(m.id), local: scope(m.scope) }
      case 'freeze':
        return { type: m.type, id: id(m.id), down: m.down }
      case 'on': {
        if (!down.has(m.id)) down.set(m.id, ++serial)
        return { ...m, handle: down.get(m.id), pad: id(m.pad), preview: id(m.preview) }
      }
      case 'keyPressure':
      case 'keyTuning': {
        const handle = down.get(m.id)
        return handle ? { type: m.type, handle, value: m.value } : null
      }
      case 'off': {
        const handle = down.get(m.id)
        down.delete(m.id)
        return handle ? { type: m.type, handle, cut: m.cut } : null
      }
      case 'release':
      case 'panic':
        down.clear()
        return m
      default:
        return m
    }
  }
  return message
}

export { commands, id as nodeNumber }
