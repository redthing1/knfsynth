;(function (M) {
  'use strict'
  const encoder = new TextEncoder()
  const bytes = (value) => encoder.encode(JSON.stringify(value))

  function encodeTo(send) {
    const cached = new Map()
    const budget = M.limits.recordingSeconds * M.limits.maxRate
    let frames = 0
    const message = M.commands()
    function program(patch) {
      // only the active graph crosses to the worklet. the document retains
      // all parked settings, which may refer to other recordings.
      const live = (key, value) =>
        key === 'variants' || key === 'views' || key === 'automation' ? undefined : value
      return encoder.encode(JSON.stringify(patch, live))
    }

    function provide(patch, items) {
      const incoming = new Map(items)
      for (const [key, frame] of incoming) {
        if (!frame) throw Error('Missing recording')
        cached.set(key, frame.samples.length)
        frames += frame.samples.length
      }

      // never drop a live reference. keep recent short takes for quick undo
      // within the space of one maximum-size recording.
      if (patch && frames > budget) {
        const live = new Set(M.media.active(patch).map(([key]) => key))
        for (const [key, count] of cached) {
          if (live.has(key) || incoming.has(key)) continue
          cached.delete(key)
          frames -= count
          send({ type: 'forget', key: encoder.encode(key) })
          if (frames <= budget) break
        }
      }

      if (incoming.size)
        send({
          type: 'materials',
          items: Array.from(incoming, ([key, data]) => [encoder.encode(key), data])
        })
    }

    return (m) => {
      if (m.type === 'program') provide(m.patch, M.media.active(m.patch, cached))
      if (m.type === 'panel') {
        const assets = m.changes.filter((change) => change.key === 'asset')
        if (assets.length) {
          const fresh = []
          for (const change of assets) {
            const key = change.value?.id
            if (key && !cached.has(key)) fresh.push([key, M.media.frames.get(key)])
          }
          provide(m.patch, fresh)
        }
      }
      const data = message(m)
      if (!data) return
      if (data.type === 'program') {
        data.data = program(data.patch)
        delete data.patch
      }
      if (data.type === 'phrase') data.data = bytes(data.data)
      if (data.type === 'panel')
        for (const c of data.changes) {
          if ('drawing' in c) c.drawing = c.drawing == null ? new Uint8Array() : bytes(c.drawing)
          if (c.holds) c.holds = Float64Array.from(c.holds)
        }
      send(data)
    }
  }

  M.encodeTo = encodeTo
})(KNF.Instruments)
