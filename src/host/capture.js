import { limits } from '../knf/patch/catalog.js'

// The web player borrows the whole buffer. A native window receives a
// succession of slices in the same order, independent of the meters.
export function recorder(port) {
  let current,
    serial = 0

  async function begin(recent, held) {
    if (current) throw Error('Already recording')
    const take = { id: ++serial, length: 0 }
    current = take
    try {
      await port.wake?.()
      if (take !== current) return null
      const rate = Math.round(port.sampleRate)
      if (!(rate >= limits.minRate && rate <= limits.maxRate)) throw Error('Audio unavailable')
      take.rate = rate
      take.samples = new Float32Array(
        held
          ? Math.ceil(rate * 0.32)
          : rate * (recent ? limits.recentSeconds : limits.recordingSeconds)
      )
      return await new Promise((resolve) => {
        take.resolve = resolve
        port.capture(take.id, take.samples, recent, held)
      })
    } finally {
      if (current === take) current = null
    }
  }

  function cancel() {
    if (!current) return
    const take = current
    current = null
    if (take.samples) port.capture(0)
    take.resolve?.(null)
  }

  function stop() {
    if (!current?.samples) return cancel()
    port.capture(current.id)
  }

  function receive({ id, samples, done }) {
    if (!current || id !== current.id) return
    if (current.rate !== Math.round(port.sampleRate)) return cancel()
    if (samples instanceof Float32Array) current.samples = samples
    else current.samples.set(samples, current.length)
    current.length += samples.length
    if (!done) return
    const take = current
    current = null
    take.resolve({ samples: take.samples.subarray(0, take.length), rate: take.rate })
  }

  return {
    start: () => begin(false),
    recent: () => begin(true),
    held: port.canKeep ? (id) => begin(true, id) : undefined,
    stop,
    cancel,
    receive,
    get seconds() {
      return current?.rate ? current.length / current.rate : 0
    }
  }
}
