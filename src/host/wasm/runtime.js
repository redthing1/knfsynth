import { monitor } from '../monitor.js'

// No DOM or document state. One instance is shared by all voice and drum
// paths in an instrument. Only the worklet holds live audio state.
function runtime(module, rate, nodeIds, announce = () => {}) {
  const api = new WebAssembly.Instance(module).exports
  api._initialize()
  api.initialize(rate)

  const meters = monitor(nodeIds, announce)
  let focus = 0,
    observed,
    signals,
    revision,
    buffer,
    left,
    right,
    numbers

  // Installing a larger patch can grow wasm memory. Never cache a view
  // across a change of backing store, or allocate new views every quantum.
  function refresh() {
    if (buffer === api.memory.buffer) return
    buffer = api.memory.buffer
    left = new Float32Array(buffer, api.left(), 128)
    right = new Float32Array(buffer, api.right(), 128)
    numbers = new Float64Array(buffer)
    signals = new Float32Array(buffer, api.trace_data(0))
  }

  function strikes(ptr, manual) {
    if (ptr) meters.strikes(numbers, ptr / 8, manual)
  }

  function write(bytes) {
    if (!bytes.length) return 0
    const ptr = api.bytes(bytes.length)
    if (!ptr) throw Error('Document too large')
    new Uint8Array(api.memory.buffer, ptr, bytes.length).set(bytes)
    return ptr
  }

  function problem(ptr) {
    const chars = new Uint8Array(api.memory.buffer)
    let message = ''
    while (chars[ptr]) message += String.fromCharCode(chars[ptr++])
    return Error(message)
  }

  function upload([key, { rate, samples }], offset, count) {
    try {
      if (!offset && !api.begin_recording(write(key), key.length, rate, samples.length))
        throw Error('Invalid recording')
      const ptr = api.append_recording(count)
      if (!ptr) throw Error('Invalid recording size')
      const chunk =
        offset === 0 && count === samples.length
          ? samples
          : samples.subarray(offset, offset + count)
      new Float32Array(api.memory.buffer, ptr, count).set(chunk)
      if (offset + count === samples.length && !api.finish_recording())
        throw Error('Incomplete recording')
    } finally {
      refresh()
    }
  }

  function writeNumbers(data) {
    const offset = api.reserve(data.length) / 8
    refresh()
    numbers.set(data, offset)
  }

  function solo(selection) {
    if (!Array.isArray(selection)) return api.solo(selection, 0)
    writeNumbers(selection)
    api.solo(0, selection.length)
  }

  function stageBanks(data, panel) {
    writeNumbers(data)
    if (!api.stage_banks(panel)) throw Error('Invalid partial bank')
  }

  function panel(changes) {
    let drawing = 0
    for (const c of changes) {
      if (c.holds) {
        writeNumbers(c.holds)
        if (!api.holds(c.target)) throw Error('Invalid strike modulation')
      } else if (c.drawing) {
        const ok = c.listen
          ? api.listen_cycle(c.target, drawing, c.hand ?? 0, c.mask ?? 0)
          : api.draw(c.target, c.local, drawing)
        if (!ok) throw Error('Invalid drawing')
        ++drawing
      } else {
        if (!api.edit(c.target, c.index, c.local, c.value == null, c.value ?? 0))
          throw Error('Invalid setting ' + meters.name(c.target) + ' / ' + c.index)
      }
    }
  }

  const packets = []
  function accept(ticket, panel) {
    const packet = packets[0]
    if (!packet || packet.ticket > ticket) return false
    packets.shift()
    announce({ type: 'consumed' })
    const part = packet.data
    const result = part && api.unpack_table(write(part), part.length)
    // finish the stream even when a rejected panel discarded a later
    // drawing. the next table can still reference its unchanged frames.
    if (packet.ticket !== ticket || !packet.final) return false
    if (!api.stage_table(panel, result === 2)) throw Error('Invalid prepared wavetable')
    return true
  }

  let building, index
  function drawings(m, realtime) {
    const patchEdit = m.type === 'panel'
    try {
      if (building !== m) {
        building = m
        index = 0
      }
      if (patchEdit) {
        let transferred = false
        while (index < m.changes.length) {
          const c = m.changes[index]
          if (c.drawing?.ticket) {
            if (transferred || !accept(c.drawing.ticket, true)) return false
            transferred = true
          } else if (c.drawing instanceof Float64Array) {
            stageBanks(c.drawing, true)
          } else if (c.drawing) {
            const { target, local, drawing } = c
            if (!api.stage_edit(target, local, write(drawing), drawing.length))
              throw Error('Invalid drawing')
          }
          ++index
        }
      } else if (m.data.ticket) {
        if (!accept(m.data.ticket, false)) return false
      } else if (!index) {
        stage(m.data)
        index = 1
      }

      if (!api.advance_drawings(patchEdit, realtime ? 8 : 0xffffffff)) return false
      if (patchEdit) panel(m.changes)
      building = null
      return true
    } catch (error) {
      building = null
      throw error
    } finally {
      if (patchEdit && !building) api.end_edits()
    }
  }

  // A live edit can decode, prepare voices and transfer held notes on
  // separate blocks. The first sound and offline renders are ready at once.
  function program(m, realtime) {
    const gradual = realtime && revision != null && !m.restart
    if (building !== m) {
      if (m.batches) for (const rows of m.batches) stage(rows)
      const error = api.decode_program(write(m.data), m.data.length)
      if (error) throw problem(error)
      building = m
      index = 0
      if (gradual) return false
    }
    if (!index) {
      const error = api.prepare_program()
      if (error) {
        building = null
        throw problem(error)
      }
      index = 1
      if (gradual) return false
    }
    building = null
    writeNumbers(m.phases)
    const error = api.install(m.restart)
    if (error) throw problem(error)
    solo(m.solo)
    revision = m.revision
    return true
  }

  // rejected loads and drawings may also grow memory and detach the old views.
  function message(m, realtime = false) {
    try {
      if (m?.type === 'program') return program(m, realtime)
      if (m?.type === 'drawings' || (m?.type === 'panel' && m.changes.some((c) => c.drawing)))
        return drawings(m, realtime)
      dispatch(m)
    } finally {
      refresh()
    }
  }

  function stage(rows) {
    if (rows instanceof Float64Array) stageBanks(rows, false)
    else api.stage_drawings(write(rows), rows.length)
  }

  function dispatch(m) {
    if (!m) return
    switch (m.type) {
      case 'prepared':
        packets.push(m)
        break
      case 'focus':
        focus = m.pad
        observed = m.first ? m : undefined
        api.observe(m.first, m.last)
        break
      case 'forget':
        api.forget_recording(write(m.key), m.key.length)
        break
      case 'materials':
        for (const item of m.items) upload(item, 0, item[1].samples.length)
        break
      case 'phrase': {
        const error = api.phrase(write(m.data), m.data.length)
        if (error) throw problem(error)
        break
      }
      case 'panel':
        panel(m.changes)
        break
      case 'listen':
        api.listen(m.id, m.outlet, m.frequency ?? 0, m.hand ?? 0, m.mask ?? 0)
        break
      case 'solo':
        solo(m.id)
        break
      case 'comparePower':
        api.compare_power(m.id, m.local)
        break
      case 'freeze':
        api.freeze(m.id, m.down)
        break
      case 'on':
        strikes(
          api.on(
            m.handle,
            m.key ?? 48,
            m.v ?? 100,
            m.pad,
            m.alt,
            m.preview,
            m.channel ?? 0,
            !!m.whenIdle,
            m.repeatStep ?? 0
          ),
          m.id
        )
        break
      case 'off':
        api.off(m.handle, !!m.cut)
        break
      case 'release':
        api.off(0)
        break
      case 'transport':
        api.sync_clock(m.beat ?? NaN, m.bpm ?? 0, m.increment ?? 0, !!m.playing, m.seconds ?? NaN)
        break
      case 'loop':
        api.loop(m.play)
        break
      case 'panic':
        api.panic()
        break
      case 'keyPressure':
        api.key_pressure(m.handle, m.value ?? 0, m.value === null)
        break
      case 'keySustain':
        api.key_sustain(m.handle)
        break
      case 'keyTuning':
        api.key_tuning(m.handle, m.value ?? 0)
        break
      case 'pressure':
      case 'wheel':
      case 'bend':
        api[m.type](m.value)
        break
    }
  }

  function render(l, r) {
    for (let start = 0; start < l.length; start += 128) {
      const count = Math.min(128, l.length - start)
      const hits = api.render(count)
      if (count === 128) {
        l.set(left, start)
        r.set(right, start)
      } else {
        for (let i = 0; i < count; i++) {
          l[i + start] = left[i]
          r[i + start] = right[i]
        }
      }
      if (hits) strikes(hits)
    }
  }

  const info = (read = meters.status) => read(numbers, api.status(focus) / 8, revision ?? 0)

  function trace(packet, spare) {
    if (!observed) return
    const count = api.trace_samples()
    if (!count) return
    const samples = spare?.length >= count ? spare : new Float32Array(count)
    for (let i = 0; i < count; i++) samples[i] = signals[i]
    packet.samples = samples
    packet.count = count
    packet.first = observed.first
    packet.last = observed.last
    packet.rate = rate
  }

  function heldAudio(id, samples) {
    const n = api.held_frames(id)
    if (n > samples.length) return 0
    if (n) samples.set(new Float32Array(api.memory.buffer, api.held_data(), n))
    return n
  }

  refresh()
  return { render, message, info, trace, upload, heldAudio, recentFrames: api.recent_frames }
}

export { runtime }
