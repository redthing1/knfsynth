;(function (M) {
  'use strict'
  function worklet(K) {
    class Processor extends AudioWorkletProcessor {
      constructor(options) {
        super()
        const { module, nodeIds, initial } = options.processorOptions
        const announce = (message) => this.port.postMessage(message)
        this.player = K.runtime(module, sampleRate, nodeIds, announce)
        for (const m of initial) this.player.message(m)
        const report = (message) => announce({ type: 'error', message })
        const recycle = (buffer) => this.port.postMessage({ type: 'spare', buffer }, [buffer])
        this.inbox = K.delivery(this.player, report, recycle)
        this.next = 0

        // one meter frame may be in flight. notes and capture events always
        // travel separately, even while the editor is too busy to draw.
        this.frame = new Float64Array(0)
        this.port.onmessage = ({ data }) => {
          if (data.type === 'meters') this.frame = data.frame
          else this.inbox.receive(data)
        }
        this.publish = (numbers, at, revision) => {
          const size = numbers[at]
          const frame = this.frame.length >= size ? this.frame : new Float64Array(size)
          for (let i = 0; i < size; ++i) frame[i] = numbers[at + i]
          this.frame = null
          this.port.postMessage({ type: 'meters', frame, revision }, [frame.buffer])
        }
      }

      process(inputs, outputs) {
        this.inbox.advance()
        const [left, right] = outputs[0]
        this.player.render(left, right)
        if (this.frame && currentFrame >= this.next) {
          this.next = currentFrame + sampleRate / 30
          this.player.info(this.publish)
        }
        return true
      }
    }
    registerProcessor('knf-voice-drum', Processor)
  }

  // file URLs have no server. give the worklet only its local dependencies.
  function processorCode() {
    return `const M={monitor:${M.monitor},runtime:${M.runtime},delivery:${M.delivery}}\n;(${worklet})(M)`
  }

  function workletPort(port, receive) {
    const meters = M.monitor(M.nodeIds, receive)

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

    return M.encodeTo((data) => {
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
      processorOptions: { module: M.wasmModule(), nodeIds: M.nodeIds, initial }
    }
  }

  function host(callbacks) {
    let context, monitor, startup

    async function setup() {
      const ctx = context
      if (!ctx.audioWorklet || !window.AudioWorkletNode) throw Error('AudioWorklet is required')
      await ctx.audioWorklet.addModule(
        'data:text/javascript;charset=utf-8,' + encodeURIComponent(processorCode())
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

    const controls = M.playback(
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
  Object.assign(M, { processorCode, workletOptions, workletPort, host })
})(KNF.Instruments)
