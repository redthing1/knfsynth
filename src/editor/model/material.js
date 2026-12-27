// Undo, comparisons and the DSP exchange small stable sample IDs. A saved
// patch carries its own recordings, including sounds parked in other engines.
;(function (M) {
  'use strict'
  const rows = new Map(),
    frames = new Map()
  const maxSeconds = M.limits.recordingSeconds
  let count = 0

  function register(list) {
    const decoded = M.documents.collect(list)
    if (list.some((row) => rows.has(row.id))) throw Error('Duplicate recording')
    for (const row of list) {
      rows.set(row.id, Object.freeze({ ...row }))
      frames.set(row.id, decoded.get(row.id))
    }
  }

  function free(ids) {
    let id
    do id = 'user' + ++count
    while (rows.has(id) || ids?.has(id))
    return id
  }
  function fromBuffer(buffer, title) {
    if (buffer.duration > maxSeconds)
      throw Error('Choose an attack up to ' + maxSeconds + ' seconds')
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
      buffer.getChannelData(i)
    )
    const bytes = new Uint8Array(buffer.length * 3)
    for (let i = 0; i < buffer.length; i++) {
      let x = 0
      for (const a of channels) x += a[i]
      const f = Math.round(M.clamp((x * 8388608) / channels.length, -8388608, 8388607))
      bytes[i * 3] = f
      bytes[i * 3 + 1] = f >> 8
      bytes[i * 3 + 2] = f >> 16
    }
    let raw = ''
    for (let i = 0; i < bytes.length; i += 16384)
      raw += String.fromCharCode(...bytes.subarray(i, i + 16384))
    const rate = buffer.sampleRate,
      pcm = btoa(raw)
    for (const r of rows.values()) if (r.rate === rate && r.pcm === pcm) return r.id
    const id = free(),
      name = M.unique([...rows.values()], title.slice(0, 60) || 'Take')
    register([{ id, name, rate, pcm }])
    return id
  }
  function references(p, includeParked = true) {
    const result = []
    function add(strokes) {
      for (const map of Object.values(strokes))
        for (const [k, asset] of Object.entries(map)) if (k.endsWith('.asset')) result.push(asset)
    }
    for (const b of p.parts)
      for (const m of b.sources) {
        if (m.kind === 'take') result.push(m.asset)
        if (includeParked && m.variants?.take) {
          result.push(m.variants.take.asset)
          add(m.variants.take.locals)
        }
      }
    add(p.local)
    return result
  }
  function active(p, already) {
    const items = []
    const ids = new Set(references(p, false).map((x) => x.id))
    for (const id of ids)
      if (!already?.has(id)) {
        const frame = frames.get(id)
        if (!frame) throw Error('Missing recording')
        items.push([id, frame])
      }
    return items
  }
  function recordings(data) {
    const patches = data.sides || [data]
    const ids = new Set(patches.flatMap((p) => references(p)).map((x) => x.id))
    return Array.from(ids, (id) => {
      const row = rows.get(id)
      if (!row) throw Error('Missing recording')
      return row
    })
  }
  function attach(data) {
    const files = recordings(data)
    return files.length ? { ...data, recordings: files.map((row) => ({ ...row })) } : data
  }
  function checked(file) {
    M.documents.check(file)
    return file
  }
  const pack = (data) => checked(attach(M.copy(data)))

  function snapshot(s, view) {
    const sides = s.bank.map((side) => side.p)
    return attach({ format: 'KNF A/B', version: 1, sides, active: s.active, view })
  }
  const comparison = (s, view) => checked(M.copy(snapshot(s, view)))

  function restore(patches, recordings, decoded) {
    // validate the complete document first. a bad second side cannot change
    // the session's sample pool, even if the first side uses a new recording.
    const needed = new Set(decoded.keys())
    const mapped = new Map(),
      pending = []

    for (const original of recordings) {
      const { id, name, rate, pcm } = original
      const old = rows.get(id)
      const matches = (r) => r.name === name && r.rate === rate && r.pcm === pcm
      if (old) {
        // a recording id belongs to its file. preserve the label and deduplicate
        // later opens even if we had to allocate a different id here.
        const existing = matches(old) ? old : Array.from(rows.values()).find(matches)
        if (existing) {
          mapped.set(id, existing.id)
          continue
        }
      }
      const row = Object.freeze({ ...original, id: old ? free(needed) : id })
      mapped.set(id, row.id)
      pending.push({ row, frame: decoded.get(id) })
    }

    for (const patch of patches) {
      for (const ref of references(patch)) ref.id = mapped.get(ref.id)
    }
    for (const { row, frame } of pending) {
      rows.set(row.id, row)
      frames.set(row.id, frame)
    }
  }

  function fillDefaults(p) {
    for (const m of M.all(p)) {
      const variants = Object.values(m.variants || {})
      const parked = variants.flatMap((v) => v.parked || [])
      for (const model of [m, ...variants, ...parked]) {
        for (const key of M.optionalPorts[model.kind] || []) {
          if (!Object.hasOwn(model, key)) model[key] = M.defs[model.kind][key].initial
        }
      }
    }
  }

  function open(file) {
    const decoded = M.documents.open(file)
    const { recordings = [], ...body } = file
    const data = M.copy(body)
    const patches = data.sides || [data]
    for (const p of patches) fillDefaults(p)
    restore(patches, recordings, decoded)
    if (!data.sides) return { patch: data }
    return { patch: patches[0], other: patches[1], second: !!data.active, view: data.view }
  }

  M.validate = (p) => {
    M.documents.checkEdit(p, recordings(p))
    return p
  }
  M.media = {
    rows,
    frames,
    register,
    fromBuffer,
    active,
    recordings,
    pack,
    snapshot,
    comparison,
    open,
    maxSeconds
  }
})(KNF.Instruments)
