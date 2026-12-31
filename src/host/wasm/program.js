import { sameTable, tableSource } from './tables.js'
import { frameCount } from '../../knf/patch/cycles.js'
import {
  audioDrivers,
  isOscillator,
  isAudioDriver,
  motionOutputs,
  oscillators,
  shapes
} from '../../knf/patch/catalog.js'

// A drawing can sit on a module or on a pad stroke as "n42.partials".
const tables = new Map(['bank', 'field', 'table'].map((kind) => [shapes[kind].key, kind]))
const batchBudget = 256 * 1024

function programEncoder(prepare) {
  let previous = new Map()

  return (patch, restart) => {
    const triggers = new Set(),
      signals = new Set()
    for (const part of patch.parts) {
      for (const source of part.sources) if (source.triggerFrom) triggers.add(source.triggerFrom)
      for (const wire of part.wires || []) if (wire.outlet === 'audio') signals.add(wire.from)
    }

    const current = new Map()
    const drawings = []
    const batches = []
    let size = 0

    function flush() {
      batches.push('[' + drawings.join(',') + ']')
      drawings.length = 0
      size = 0
    }

    function append(kind, value, data) {
      // sparse banks are short on the wire but every level and phase still
      // needs decoding. budget at least six characters per number.
      const pairs = kind === 'bank' ? (value.points?.length ?? 0) * (value.offsets?.length ?? 0) : 0
      const cycles = kind === 'table' ? frameCount(value) : 0
      const cost = Math.max(data.length, 12 * pairs, (cycles * batchBudget) / 8)
      if (drawings.length && size + cost > batchBudget) flush()
      drawings.push(`{"kind":"${kind}","data":${data}}`)
      size += cost
      // spectral interpolation also prepares the path between two frames.
      // let the worklet build these in slices before publishing the graph.
      if (cycles && (value.blend === 'spectral' || cycles > 4)) flush()
    }

    function table(value) {
      const source = tableSource(value)
      const match = (map) => {
        for (const [key, index] of map)
          if (typeof key === 'object' && sameTable(key, source)) return index
      }
      const found = match(current)
      if (found !== undefined) return { ref: found }
      const ref = current.size
      current.set(source, ref)
      const old = restart ? undefined : match(previous)
      if (old !== undefined) drawings.push(old)
      else {
        if (drawings.length) flush()
        batches.push(prepare(source))
      }
      return { ref }
    }

    function live(key, value) {
      if (key === 'views' || key === 'automation') return
      if (key === 'variants') {
        // a dormant output still owns its connections. keep the contact
        // model only when a live sample refers to it.
        const ports = Object.entries(value).filter(
          ([kind]) =>
            motionOutputs[kind] ||
            (kind === 'contact' && triggers.has(this.id)) ||
            (!isOscillator(this) && oscillators.includes(kind)) ||
            (signals.has(this.id) && !isAudioDriver(this) && audioDrivers.includes(kind))
        )
        return ports.length ? Object.fromEntries(ports) : undefined
      }
      if (!value || typeof value !== 'object') return value

      const dot = key.indexOf('.')
      const kind = tables.get(dot < 0 ? key : key.slice(dot + 1))
      if (!kind || (dot < 0 && this.kind !== kind)) return value

      if (prepare && kind === 'table') return table(value)

      // Mutable editor objects can be changed in place or replaced by undo.
      // Compare the actual data. Small drawings can travel inline.
      const data = JSON.stringify(value)
      if (kind !== 'table' && data.length < 4096) return value
      const identity = kind + data
      if (!current.has(identity)) {
        const old = restart ? undefined : previous.get(identity)
        current.set(identity, current.size)
        if (old === undefined) append(kind, value, data)
        else drawings.push(old)
      }
      return { ref: current.get(identity) }
    }

    const graph = JSON.stringify(patch, live)
    previous = current
    const body = `{"patch":${graph},"drawings":[${drawings.join(',')}]}`
    return { body, batches }
  }
}

export { programEncoder }
