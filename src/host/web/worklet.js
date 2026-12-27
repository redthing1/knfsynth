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
      if (this.frame && scope.currentFrame >= this.next) {
        this.next = scope.currentFrame + scope.sampleRate / 30
        this.player.info(this.publish)
      }
      return true
    }
  }
  scope.registerProcessor('knf-voice-drum', Processor)
}
