import { packer } from '../wasm/pack.js'

// numbered placeholders travel with the original commands. keep only a
// small window of prepared samples in flight, even if playback is suspended.
function tableQueue(module, script, send, surface = globalThis) {
  const jobs = []
  let ticket = 0,
    credits = 8
  let worker, local, active, busy, stopped
  let first = true

  function reply(packet) {
    if (stopped) return
    busy = false
    const job = jobs[0]
    send({ type: 'prepared', ticket: job.ticket, ...packet })
    if (packet.final) {
      jobs.shift()
      active = false
    }
    pump()
  }

  function fallback() {
    if (stopped) return
    worker?.terminate()
    worker = null
    if (busy) ++credits
    busy = active = false
    pump()
  }

  function start() {
    first = false
    if (!script || !surface.Worker) return
    const url = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }))
    try {
      worker = new surface.Worker(url)
      worker.onmessage = ({ data }) => reply(data)
      worker.onerror = (error) => {
        error.preventDefault()
        fallback()
      }
      worker.postMessage({ module })
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  function pump() {
    if (busy || !credits || !jobs.length || stopped) return
    --credits
    const source = active ? null : jobs[0].source
    busy = active = true
    try {
      if (first) start()
      if (worker) {
        worker.postMessage(source)
        return
      }
    } catch {
      fallback()
      return
    }

    // the same wasm packer can yield between chunks on the editor thread
    // when local policy prevents creation of a dedicated worker.
    surface.setTimeout(() => {
      if (stopped) return
      let packet
      try {
        local ??= packer(module)
        packet = local(source)
      } catch {
        packet = { final: true }
      }
      reply(packet)
    }, 0)
  }

  function prepare(source, previous) {
    const last = jobs.at(-1)
    if (previous && last?.ticket === previous.ticket && (jobs.length > 1 || !active)) {
      last.source = source
      return previous
    }
    jobs.push({ ticket: ++ticket, source })
    pump()
    return { ticket }
  }

  function consumed() {
    ++credits
    pump()
  }

  function close() {
    stopped = true
    worker?.terminate()
    jobs.length = 0
  }

  return { prepare, consumed, close }
}

export { tableQueue }
