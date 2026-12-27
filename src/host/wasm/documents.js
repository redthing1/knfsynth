;(function (M) {
  'use strict'
  // document reads can grow memory. this instance owns no live audio or plot views.
  const api = new WebAssembly.Instance(M.wasmModule()).exports
  api._initialize()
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
  }

  function checkEdit(patch, files) {
    if (!files.length) return check(patch)

    // charge the exact size of a full document without moving the pcm.
    // validated base64 characters always occupy one byte in a json string.
    const graph = encoder.encode(JSON.stringify(patch))
    const headers = files.map((row) => ({ ...row, pcm: '' }))
    const extra = encoder.encode(',"recordings":' + JSON.stringify(headers)).length
    const audio = files.reduce((n, row) => n + row.pcm.length, 0)
    if (graph.length + extra + audio > M.limits.fileBytes) throw Error('Document too large')

    try {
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
    check(data, samplesOnly ? 2 : 1)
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
    return frames
  }

  M.documents = {
    check,
    checkEdit,
    open: (file) => read(file, false),
    collect: (rows) => read(rows, true)
  }
})(KNF.Instruments)
