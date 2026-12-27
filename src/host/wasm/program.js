import { shapes } from '../../knf/patch/catalog.js'

// A drawing can sit on a module or on a pad stroke as "n42.partials".
const tables = new Map(['bank', 'field'].map((kind) => [shapes[kind].key, kind]))

function programEncoder() {
  let previous = new Map()

  return (patch, restart) => {
    const current = new Map()
    const drawings = []

    function live(key, value) {
      if (key === 'variants' || key === 'views' || key === 'automation') return
      if (!value || typeof value !== 'object') return value

      const dot = key.indexOf('.')
      const kind = tables.get(dot < 0 ? key : key.slice(dot + 1))
      if (!kind || (dot < 0 && this.kind !== kind)) return value

      // Mutable editor objects can be changed in place or replaced by undo.
      // Compare the actual data. Small drawings can travel inline.
      const data = JSON.stringify(value)
      if (data.length < 4096) return value
      const identity = kind + data
      if (!current.has(identity)) {
        const old = restart ? undefined : previous.get(identity)
        current.set(identity, drawings.length)
        drawings.push(old ?? `{"kind":"${kind}","data":${data}}`)
      }
      return { ref: current.get(identity) }
    }

    const graph = JSON.stringify(patch, live)
    previous = current
    return `{"patch":${graph},"drawings":[${drawings.join(',')}]}`
  }
}

export { programEncoder }
