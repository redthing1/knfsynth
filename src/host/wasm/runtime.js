;(function (M) {
  'use strict'
  // No DOM or document state. One instance is shared by all voice and drum
  // paths in an instrument. Only the worklet holds live audio state.
  function runtime(module, rate, nodeIds, announce = () => {}) {
    const api = new WebAssembly.Instance(module).exports
    api._initialize()
    api.initialize(rate)

    const meters = M.monitor(nodeIds, announce)
    let focus = 0,
      revision = 0,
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

    function panel(changes) {
      for (const c of changes) {
        if (c.holds) {
          writeNumbers(c.holds)
          if (!api.holds(c.target)) throw Error('Invalid strike modulation')
        } else if (c.drawing) {
          if (!api.draw(c.target, c.local, write(c.drawing), c.drawing.length))
            throw Error('Invalid drawing')
        } else {
          if (!api.edit(c.target, c.index, c.local, c.value == null, c.value ?? 0))
            throw Error('Invalid setting ' + meters.name(c.target) + ' / ' + c.index)
        }
      }
    }

    // rejected loads and drawings may also grow memory and detach the old views.
    function message(m) {
      try {
        dispatch(m)
      } finally {
        refresh()
      }
    }

    function dispatch(m) {
      if (!m) return
      switch (m.type) {
        case 'focus':
          focus = m.pad
          break
        case 'forget':
          api.forget_recording(write(m.key), m.key.length)
          break
        case 'materials':
          for (const item of m.items) upload(item, 0, item[1].samples.length)
          break
        case 'program': {
          writeNumbers(m.phases)
          const error = api.install(write(m.data), m.data.length, m.restart, m.solo)
          if (error) throw problem(error)
          revision = m.revision
          break
        }
        case 'phrase': {
          const error = api.phrase(write(m.data), m.data.length)
          if (error) throw problem(error)
          break
        }
        case 'panel':
          panel(m.changes)
          break
        case 'listen':
          api.listen(m.id, m.upper)
          break
        case 'solo':
          api.solo(m.id)
          break
        case 'on':
          strikes(
            api.on(m.handle, m.key ?? 48, m.v ?? 100, m.pad, m.alt, m.preview, m.channel ?? 0),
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
        case 'pressure':
          api.pressure(m.value)
          break
        case 'bend':
          api.bend(m.value)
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

    const info = (read = meters.status) => read(numbers, api.status(focus) / 8, revision)

    refresh()
    return { render, message, info, upload }
  }

  function midiPort(port, receiver) {
    const api = new WebAssembly.Instance(M.wasmModule()).exports
    api._initialize()
    const actions = [
      (id, key, value, channel) => receiver.press(id, key, value, channel),
      (id) => receiver.release(id),
      (id) => receiver.release(id, true),
      (_, key, value) => receiver.pressure(value),
      (_, key, value) => receiver.bend(value)
    ]
    const output = new Float64Array(api.memory.buffer)
    return (status, first = 0, second = 0) => {
      let offset = api.midi(status, first, second) / 8
      const count = output[offset++]
      for (let i = 0; i < count; i++) {
        const apply = actions[output[offset++]]
        const id = 'midi' + port + '/' + output[offset++]
        apply(id, output[offset++], output[offset++], output[offset++])
      }
    }
  }

  Object.assign(M, { runtime, midiPort })
})(KNF.Instruments)
