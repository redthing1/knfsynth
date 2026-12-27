import { monitor as createMonitor } from '../monitor.js'
import { playback } from '../playback.js'
import { encodeTo } from '../wasm/messages.js'
import { wasmModule } from '../wasm/module.js'
import { nodeIds } from '../../knf/patch/catalog.js'

function workletPort(port, receive) {
  const meters = createMonitor(nodeIds, receive)

  // keep one returned allocation per player. the editor owns the immutable
  // take and the worklet only borrows its copy until the last block arrives.
  let spare
  port.onmessage = ({ data }) => {
    if (data.type === 'meters') {
      const status = meters.status(data.frame, 0, data.revision)
      port.postMessage(data, [data.frame.buffer])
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
    if (data.type === 'program' || data.type === 'phrase')
      return port.postMessage(data, [data.data.buffer])
    if (data.type !== 'materials') return port.postMessage(data)
    const items = data.items.map(([id, frame]) => [
      id,
      { rate: frame.rate, samples: copy(frame.samples) }
    ])
    port.postMessage(
      { ...data, items },
      items.map(([, frame]) => frame.samples.buffer)
    )
  })
}

// offline contexts can finish before the first port message is delivered.
function workletOptions(initial = []) {
  return {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    processorOptions: { module: wasmModule(), nodeIds: nodeIds, initial }
  }
}

function host(callbacks, processor) {
  let context, monitor, startup

  async function setup() {
    const ctx = context
    if (!ctx.audioWorklet || !window.AudioWorkletNode) throw Error('AudioWorklet is required')
    await ctx.audioWorklet.addModule(
      'data:text/javascript;charset=utf-8,' + encodeURIComponent(processor)
    )

    const node = new AudioWorkletNode(ctx, 'knf-voice-drum', workletOptions())
    monitor = ctx.createAnalyser()
    monitor.fftSize = controls.scope.length
    monitor.connect(ctx.destination)
    node.connect(monitor)
    node.onprocessorerror = () => {
      node.disconnect()
      node.port.close()
      monitor.disconnect()
      controls.detach()
      startup = context = null
      ctx.close().catch((e) => callbacks.error(e.message))
      callbacks.error('Audio stopped · play a note to restart')
    }
    controls.attach(workletPort(node.port, controls.receive))
  }
  function openContext() {
    if (!context)
      context = new AudioContext({
        latencyHint: 'interactive'
      })
    if (context.state !== 'running') context.resume().catch((err) => callbacks.error(err.message))
    return context
  }

  const controls = playback(
    {
      wake() {
        openContext()
        startup ??= setup().catch((e) => {
          startup = null
          throw e
        })
        return startup
      },
      readScope(buffer) {
        monitor?.getFloatTimeDomainData(buffer)
      },
      get started() {
        return !!startup
      },
      get mode() {
        return monitor && context ? 'AudioWorklet' : ''
      },
      get running() {
        return context?.state === 'running'
      },
      get sampleRate() {
        return context?.sampleRate
      }
    },
    callbacks
  )
  return controls
}

export { workletOptions, workletPort, host }
