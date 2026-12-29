import { limits, shapes } from '../../knf/patch/catalog.js'
import { gridOf } from '../../knf/patch/cycles.js'
import { tableSource } from './tables.js'
import { passTable } from './pack.js'

// document reads can grow memory. this instance owns no live audio or plot views.
export function reader(api) {
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()

  function write(data) {
    const ptr = api.bytes(data.length)
    if (!ptr) throw Error('Document too large')
    new Uint8Array(api.memory.buffer, ptr, data.length).set(data)
    return ptr
  }

  function verify(error) {
    if (error) {
      const memory = new Uint8Array(api.memory.buffer)
      throw Error(decoder.decode(memory.subarray(error, memory.indexOf(0, error))))
    }
  }

  function check(data, mode = 0) {
    write(encoder.encode(JSON.stringify(data)))
    verify(api.check(mode))
    const updated = api.converted_file()
    if (!updated) return data
    const bytes = new Uint8Array(api.memory.buffer)
    return JSON.parse(decoder.decode(bytes.subarray(updated, bytes.indexOf(0, updated))))
  }

  function checkEdit(patch, files, portable = (data) => data) {
    const tables = []
    const field = shapes.table.key
    let replaced = 0
    const graph = encoder.encode(
      JSON.stringify(patch, function (key, data) {
        if (!(key === field && this.kind === 'table') && !key.endsWith('.' + field)) return data

        const source = tableSource(data)
        // use a conservative bound for finite json numbers. if the document
        // approaches the limit we'll charge its true size below.
        const frames = new Set(gridOf(data).rows.flatMap((row) => row.frames))
        const body = JSON.stringify(data, function (key, value) {
          return key === 'samples' && frames.has(this) ? [] : value
        })
        replaced += encoder.encode(body).length + 32 * source.count * source.length
        return { ref: tables.push(source) - 1 }
      })
    )

    // charge the exact size of a full document without moving the pcm.
    // validated base64 characters always occupy one byte in a json string.
    const headers = files.map((row) => ({ ...row, pcm: '' }))
    const extra = files.length
      ? encoder.encode(',"recordings":' + JSON.stringify(headers)).length
      : 0
    const audio = files.reduce((n, row) => n + row.pcm.length, 0)
    if (graph.length + replaced + extra + audio > limits.fileBytes) {
      const exact = encoder.encode(JSON.stringify(portable(patch))).length
      if (exact + extra + audio > limits.fileBytes) throw Error('Document too large')
    }

    try {
      for (const source of tables) passTable(api, api.table_input, source)
      for (const row of files) {
        const key = encoder.encode(row.id)
        api.reference(write(key), key.length, row.rate)
      }
      write(graph)
      verify(api.check_edit())
    } finally {
      api.release_samples()
    }
  }

  function read(data, samplesOnly) {
    const file = check(data, samplesOnly ? 2 : 1)
    const frames = new Map()
    try {
      for (const row of samplesOnly ? data : (data.recordings ?? [])) {
        const name = encoder.encode(row.id)
        const ptr = api.samples(write(name), name.length)
        if (!ptr) throw Error('Missing recording')
        const view = new Float32Array(api.memory.buffer, ptr, row.pcm.length / 4)
        frames.set(row.id, { rate: row.rate, samples: view.slice() })
      }
    } finally {
      api.release_samples()
    }
    return samplesOnly ? frames : { file, frames }
  }

  return {
    check,
    checkEdit,
    inheritedRelease: api.inherited_release,
    open: (file) => read(file, false),
    collect: (rows) => read(rows, true)
  }
}
