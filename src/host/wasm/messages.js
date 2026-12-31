import { media } from '../../editor/model/material.js'
import { commands } from '../commands.js'
import { bankSource } from './banks.js'
import { tableSource } from './tables.js'
import { programEncoder } from './program.js'
import { limits } from '../../knf/patch/catalog.js'

const encoder = new TextEncoder()
const bytes = (value) => encoder.encode(JSON.stringify(value))

function encodeTo(send, prepare) {
  const cached = new Map()
  const budget = limits.recordingSeconds * limits.maxRate
  let frames = 0,
    queued
  const message = commands()
  const program = programEncoder(prepare)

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
      const live = new Set(media.active(patch).map(([key]) => key))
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
    const previous = queued
    queued = undefined
    if (m.type === 'program') provide(m.patch, media.active(m.patch, cached))
    if (m.type === 'panel') {
      const assets = m.changes.filter((change) => change.key === 'asset')
      if (assets.length) {
        const fresh = []
        for (const change of assets) {
          const key = change.value?.id
          if (key && !cached.has(key)) fresh.push([key, media.frames.get(key)])
        }
        provide(m.patch, fresh)
      }
    }
    let data = message(m)
    if (!data) return
    if (m.startupFrame != null) data.startupFrame = m.startupFrame
    if (data.type === 'program') {
      const { body, batches } = program(data.patch, data.restart)
      data.data = encoder.encode(body)
      if (batches.length)
        data.batches = batches.map((rows) =>
          typeof rows === 'string' ? encoder.encode(rows) : rows
        )
      delete data.patch
    }
    if (data.type === 'phrase') data.data = bytes(data.data)
    // the headphones use the same worker and bounded transfers as edits.
    if (data.type === 'listen' && data.cycle) {
      const probe = { kind: 'table', target: data.id, local: 0, drawing: data.cycle, listen: true }
      if (data.hand) {
        probe.hand = data.hand
        probe.mask = data.mask
      }
      data = { type: 'panel', changes: [probe] }
    }
    if (data.type === 'panel')
      for (const c of data.changes) {
        if (prepare && c.kind === 'table' && c.drawing) {
          // consecutive points in a drag may replace a job still waiting to
          // start. a key, a parameter edit or a graph change ends that run.
          const single = data.changes.length === 1
          const same =
            single &&
            previous?.target === c.target &&
            previous.local === c.local &&
            previous.listen === c.listen
          const pending = same ? previous.drawing : undefined
          c.drawing = prepare(tableSource(c.drawing), pending)
          if (single) queued = c
          if (c.drawing === pending) return
        } else if (c.kind === 'bank' && c.drawing) {
          c.drawing = bankSource(c.drawing) ?? bytes(c.drawing)
        } else if ('drawing' in c) {
          c.drawing = c.drawing == null ? new Uint8Array() : bytes(c.drawing)
        }
        if (c.holds) c.holds = Float64Array.from(c.holds)
      }
    send(data)
  }
}

export { encodeTo }
