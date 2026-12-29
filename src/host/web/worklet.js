import { runtime } from '../wasm/runtime.js'
import { delivery } from '../wasm/delivery.js'

export function register(scope) {
  class Processor extends scope.AudioWorkletProcessor {
    constructor(options) {
      super()
      const { module, nodeIds, initial } = options.processorOptions
      const announce = (message) => this.port.postMessage(message)
      this.player = runtime(module, scope.sampleRate, nodeIds, announce)
      for (const m of initial) this.player.message(m)
      const report = (message) => announce({ type: 'error', message })
      const recycle = (buffer) => this.port.postMessage({ type: 'spare', buffer }, [buffer])
      this.inbox = delivery(this.player, report, recycle)
      this.next = 0

      // one meter frame may be in flight. notes and capture events always
      // travel separately, even while the editor is too busy to draw.
      this.frame = new Float64Array(0)
      this.port.onmessage = ({ data }) => {
        if (data.type === 'meters') this.frame = data.frame
        else if (data.type === 'capture') {
          if (!data.id) this.take = null
          else if (data.samples) this.take = { id: data.id, samples: data.samples, at: 0 }
          else if (data.id === this.take?.id) this.finish()
        } else this.inbox.receive(data)
      }
      this.publish = (numbers, at, revision) => {
        const size = numbers[at]
        const frame = this.frame.length >= size ? this.frame : new Float64Array(size)
        for (let i = 0; i < size; ++i) frame[i] = numbers[at + i]
        this.frame = null
        const packet = { type: 'meters', frame, revision }
        if (this.take) packet.seconds = this.take.at / scope.sampleRate
        this.port.postMessage(packet, [frame.buffer])
      }
    }

    finish() {
      const { id, samples, at } = this.take
      this.take = null
      this.port.postMessage({ type: 'capture', id, samples: samples.subarray(0, at), done: true }, [
        samples.buffer
      ])
    }

    process(inputs, outputs) {
      this.inbox.advance()
      const [left, right] = outputs[0]
      this.player.render(left, right)
      const take = this.take
      if (take) {
        const n = Math.min(left.length, take.samples.length - take.at)
        for (let i = 0; i < n; i++) take.samples[take.at++] = (left[i] + right[i]) * 0.5
        if (take.at === take.samples.length) this.finish()
      }
      if (this.frame && scope.currentFrame >= this.next) {
        this.next = scope.currentFrame + scope.sampleRate / 30
        this.player.info(this.publish)
      }
      return true
    }
  }
  scope.registerProcessor('knf-voice-drum', Processor)
}
