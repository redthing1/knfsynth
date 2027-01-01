import { monitor as createMonitor } from '../monitor.js'
import { playback } from '../playback.js'
import { nodeNumber } from '../commands.js'
import { encodeTo } from '../wasm/messages.js'
import { tableQueue } from './tables.js'
import { math, wasmModule } from '../wasm/module.js'
import { limits, nodeIds } from '../../knf/patch/catalog.js'

function workletPort(port, receive, tables) {
  const meters = createMonitor(nodeIds, receive)

  // keep one returned allocation per player. the editor owns the immutable
  // take and the worklet only borrows its copy until the last block arrives.
  let spare
  port.onmessage = ({ data }) => {
    if (data.type === 'consumed') return tables.consumed()
    if (data.type === 'meters') {
      const status = meters.status(data.frame, 0, data.revision)
      if (data.seconds) status.captured = data.seconds
      const transfer = [data.frame.buffer]
      if (data.samples) {
        const levels = math.liveSpectrum(data.samples.subarray(0, data.count), data.rate)
        status.spectrum = meters.spectrum(data, levels)
        transfer.push(data.samples.buffer)
      }
      port.postMessage(data, transfer)
      return receive(status)
    }
    if (data.type !== 'spare') return receive(data)
    if (!spare || data.buffer.byteLength > spare.byteLength) spare = data.buffer
  }

  function copy(samples) {
    if (!spare || spare.byteLength < samples.byteLength) return samples.slice()
    const view = new Float32Array(spare, 0, samples.length)
    spare = undefined
    view.set(samples)
    return view
  }

  return encodeTo((data) => {
    if (data.type === 'program' || data.type === 'phrase') {
      const transfer = [data.data.buffer]
      for (const batch of data.batches ?? []) if (batch.buffer) transfer.push(batch.buffer)
      return port.postMessage(data, transfer)
    }
    if (data.type !== 'materials') return port.postMessage(data)
    const items = data.items.map(([id, frame]) => [
      id,
      { rate: frame.rate, samples: copy(frame.samples) }
    ])
    port.postMessage(
      { ...data, items },
      items.map(([, frame]) => frame.samples.buffer)
    )
  }, tables?.prepare)
}

// offline contexts can finish before the first port message is delivered.
function workletOptions(initial = []) {
  return {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    processorOptions: { module: wasmModule(), nodeIds, initial, recent: limits.recentSeconds }
  }
}

function host(callbacks, processor, surface = window, script) {
  let current

  function close() {
    if (!current) return
    const { context, monitor, node, tables } = current
    controls.detach()
    current = null
    tables?.close()

    if (node) {
      node.onprocessorerror = node.port.onmessage = null
      node.port.close()
      node.disconnect()
    }
    monitor?.disconnect()
    context.close().catch((e) => callbacks.error(e.message))
  }

  async function prepare(player) {
    const { context } = player
    if (!context.audioWorklet || !surface.AudioWorkletNode) throw Error('AudioWorklet is required')
    await context.audioWorklet.addModule(
      'data:text/javascript;charset=utf-8,' + encodeURIComponent(processor)
    )
    // a restored page may have opened another context during compilation.
    if (current !== player) return

    const node = new surface.AudioWorkletNode(context, 'knf-voice-drum', workletOptions())
    player.node = node
    node.onprocessorerror = () => {
      if (current !== player) return
      close()
      if (player.ready) callbacks.error('Audio stopped · play a note to restart')
    }
  }

  function open() {
    const player = { context: new surface.AudioContext({ latencyHint: 'interactive' }) }
    current = player
    player.prepared = prepare(player)
    return player
  }

  async function prime() {
    if (current || surface.document?.hidden) return
    // Leave the processor disconnected. The first gesture picks the patch.
    let player
    try {
      player = open()
      await Promise.all([player.context.suspend(), player.prepared])
    } catch {
      // Some browsers need a gesture to open audio. Retry on demand.
      if (player && current === player && !player.ready) close()
    }
  }

  async function connect(player) {
    await player.prepared
    if (current !== player) return
    const { node, context } = player
    const monitor = context.createAnalyser()
    player.monitor = monitor
    monitor.fftSize = controls.scope.length
    monitor.connect(context.destination)
    node.connect(monitor)
    const forward = (m) => node.port.postMessage(m, m.data ? [m.data.buffer] : [])
    player.tables = tableQueue(wasmModule(), script, forward, surface)
    controls.attach(workletPort(node.port, controls.receive, player.tables))
  }

  function resume(player) {
    // Queue the first resume even if the idle suspend is still in flight.
    if (!player.ready || player.context.state !== 'running') {
      player.context.resume().catch((e) => {
        if (current === player) callbacks.error(e.message)
      })
    }
  }

  function wake(event) {
    // On touch the first key can lift before the context is allowed to run.
    const key = event?.type === 'on' || event?.type === 'off'
    const at = key && (!controls.info || !controls.running) ? performance.now() : null
    if (!current?.ready) {
      // iOS silences ambient Web Audio with the ringer.
      const session = surface.navigator?.audioSession
      if (session) session.type = 'playback'
    }
    const player = current ?? open()
    if (at != null) event.startupFrame = Math.round((at * player.context.sampleRate) / 1000)
    resume(player)
    player.ready ??= connect(player).catch((error) => {
      if (current !== player) return
      close()
      throw error
    })
    return player.ready
  }

  const controls = playback(
    {
      wake,
      canKeep: true,
      capture(id, samples, recent, held) {
        current.node.port.postMessage(
          { type: 'capture', id, samples, recent, held: nodeNumber(held) },
          samples ? [samples.buffer] : []
        )
      },
      readScope(buffer) {
        current?.monitor?.getFloatTimeDomainData(buffer)
      },
      get started() {
        return !!current?.ready
      },
      get mode() {
        return current?.monitor ? 'AudioWorklet' : ''
      },
      get running() {
        return !!current?.ready && current.context.state === 'running'
      },
      get sampleRate() {
        return current?.context.sampleRate
      }
    },
    callbacks
  )
  if (surface.requestIdleCallback) surface.requestIdleCallback(prime)
  else surface.setTimeout?.(prime)
  // A finger sounds the note on contact. WebKit may grant audio only on release.
  surface.addEventListener('pointerup', () => {
    if (current?.ready) resume(current)
  })
  surface.addEventListener('pagehide', close)
  return controls
}

export { workletOptions, workletPort, host }
