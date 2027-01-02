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

const solo = (selection) => (Array.isArray(selection) ? selection.map(id) : id(selection))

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

  const contacts = (index) => contactMask(Array.isArray(index) ? index : [index ?? 0])

  function outlet({ id, band, index = 0 }) {
    if (band === 'input' || band === 'frequencyIn') return limits.inputTap
    if (band === 'frequency') return 0
    const taps = effectTaps[types.get(id)]
    if (taps) return 1 + taps.indexOf(band)
    if (band === 'modeB') return limits.modes + 3 + index
    if (band === 'bodyA' || band === 'bodyB') return limits.modes + (band === 'bodyA' ? 1 : 2)
    if (['band', 'rest', 'divided', 'pulse'].includes(band)) return sourceTaps[band]
    if (band === 'harmonic' || band === 'member') return sourceTaps[band] + index
    if (band === 'peak')
      return sourceTaps.peak + Math.max(1, Math.round(index * sourceTaps.peakSteps))
    if (band === 'partial') return 2 + index
    if (band === 'contact') return contacts(index)
    return ['frame', 'mode', 'stack', 'step'].includes(band) ? 1 + index : 0
  }

  function listen(m) {
    // a hit can reach the whole instrument or a particular tap along its path.
    const through = m.band === 'strike'
    const probe = { type: m.type, id: through ? 0 : id(m.id) }
    if (m.cycle) probe.cycle = m.cycle
    else probe.outlet = through ? 0 : outlet(m)
    const input = through ? m : m.strike
    if (input) {
      probe.hand = id(input.id)
      probe.mask = contacts(input.index)
    }
    if (m.band === 'frequency' || m.band === 'frequencyIn') probe.frequency = m.index
    return probe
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
          solo: solo(m.solo),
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
        return listen(m)
      case 'solo':
        return { type: m.type, id: solo(m.id) }
      case 'comparePower':
        return { type: m.type, id: id(m.id), local: scope(m.scope) }
      case 'freeze':
        return { type: m.type, id: id(m.id), down: m.down }
      case 'on': {
        if (!down.has(m.id)) down.set(m.id, ++serial)
        return { ...m, handle: down.get(m.id), pad: id(m.pad), preview: id(m.preview) }
      }
      case 'keyPressure':
      case 'keySustain':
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
