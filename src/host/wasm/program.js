import { bankSource, sameBank } from './banks.js'
import { sameTable, tableSource } from './tables.js'
import { frameCount } from '../../knf/patch/cycles.js'
import { shapes } from '../../knf/patch/catalog.js'

// A drawing can sit on a module or on a pad stroke as "n42.partials".
const tables = new Map(['bank', 'field', 'table'].map((kind) => [shapes[kind].key, kind]))
const batchBudget = 256 * 1024
const isBank = (data) => data instanceof Float64Array

// The worklet stages one batch per block. Packed numbers need only a copy
// and a range check. Tables and text require more work in the same block.
function drawingBatches() {
  const batches = []
  const rows = []
  let size = 0

  function flush() {
    if (!rows.length) return
    if (isBank(rows[0])) {
      // Transfer ownership of the packet. Keep the source arrays to
      // recognise unchanged banks on the next edit.
      const data = new Float64Array(size)
      let at = 0
      for (const row of rows) {
        data.set(row, at)
        at += row.length
      }
      batches.push(data)
    } else batches.push('[' + rows.join(',') + ']')
    rows.length = 0
    size = 0
  }

  function stage(item, cost) {
    const packed = isBank(item)
    const budget = packed ? 65536 : batchBudget
    if (packed !== isBank(rows[0]) || size + cost > budget) flush()
    rows.push(item)
    size += cost
  }

  function append(kind, value, data) {
    const cycles = kind === 'table' ? frameCount(value) : 0
    const cost = Math.max(data.length, (cycles * batchBudget) / 8)
    stage(`{"kind":"${kind}","data":${data}}`, cost)
    if (cycles && (value.blend === 'spectral' || cycles > 4)) flush()
  }

  function table(ticket) {
    flush()
    batches.push(ticket)
  }

  function finish(graph) {
    if (isBank(rows[0])) flush()
    const body = `{"patch":${graph},"drawings":[${rows.join(',')}]}`
    return { body, batches }
  }

  return { append, stage, table, finish }
}

function programEncoder(prepare) {
  let previous = new Map()

  return (patch, restart) => {
    const current = new Map()
    const batch = drawingBatches()

    function packed(source) {
      const bank = isBank(source)
      const same = bank ? sameBank : sameTable
      const match = (map) => {
        for (const [key, index] of map) {
          if (typeof key !== 'object' || isBank(key) !== bank) continue
          if (same(key, source)) return index
        }
      }
      const found = match(current)
      if (found !== undefined) return { ref: found }
      const ref = current.size
      current.set(source, ref)
      const old = restart ? undefined : match(previous)
      if (old !== undefined) batch.stage(old, 0)
      else if (bank) batch.stage(source, source.length)
      else batch.table(prepare(source))
      return { ref }
    }

    function live(key, value) {
      if (key === 'views' || key === 'automation') return
      if (key === 'variants') {
        // The player needs the types of parked outlets. Their material
        // stays in the editor until that model becomes active again.
        return Object.fromEntries(
          Object.entries(value).map(([key, { id, kind }]) => [key, { id, kind }])
        )
      }
      if (!value || typeof value !== 'object') return value

      const dot = key.indexOf('.')
      const kind = tables.get(dot < 0 ? key : key.slice(dot + 1))
      if (!kind || (dot < 0 && this.kind !== kind)) return value

      if (prepare && kind === 'table') return packed(tableSource(value))
      if (kind === 'bank') {
        const source = bankSource(value)
        if (source) return packed(source)
      }

      // Mutable editor objects can be changed in place or replaced by undo.
      // Compare the actual data. Small drawings can travel inline.
      const data = JSON.stringify(value)
      if (kind !== 'table' && data.length < 4096) return value
      const identity = kind + data
      if (!current.has(identity)) {
        const old = restart ? undefined : previous.get(identity)
        current.set(identity, current.size)
        if (old === undefined) batch.append(kind, value, data)
        else batch.stage(old, 0)
      }
      return { ref: current.get(identity) }
    }

    const graph = JSON.stringify(patch, live)
    previous = current
    return batch.finish(graph)
  }
}

export { programEncoder }
