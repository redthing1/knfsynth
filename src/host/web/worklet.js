import { runtime } from '../wasm/runtime.js'
import { delivery } from '../wasm/delivery.js'

export function register(scope) {
  class Processor extends scope.AudioWorkletProcessor {
    constructor(options) {
      super()
      const { module, nodeIds, initial, recent } = options.processorOptions
      const announce = (message) => this.port.postMessage(message)
      this.player = runtime(module, scope.sampleRate, nodeIds, announce)
      for (const m of initial) this.player.message(m)
      const report = (message) => announce({ type: 'error', message })
      const recycle = (buffer) => this.port.postMessage({ type: 'spare', buffer }, [buffer])
      this.inbox = delivery(this.player, report, recycle)
      this.next = 0
      this.history = new Float32Array(Math.round(scope.sampleRate) * recent)
      this.written = 0

      // one meter frame may be in flight. notes and capture events always
      // travel separately, even while the editor is too busy to draw.
      this.frame = new Float64Array(0)
      this.port.onmessage = ({ data }) => {
        if (data.type === 'meters') {
          this.frame = data.frame
          if (data.samples) this.signals = data.samples
        } else if (data.type === 'capture') {
          if (!data.id) this.take = null
          else if (data.held) {
            const { id, samples, held } = data
            this.take = { id, samples, at: this.player.heldAudio(held, samples) }
            this.finish()
          } else if (data.recent) this.recent(data)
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
        this.player.trace(packet, this.signals)
        const transfer = [frame.buffer]
        if (packet.samples) transfer.push(packet.samples.buffer)
        this.port.postMessage(packet, transfer)
      }
    }

    recent({ id, samples }) {
      // The window supplies the destination. Keep collecting during
      // transfer, even if the player requests the same passage twice.
      const n = Math.min(
        samples.length,
        this.history.length,
        this.written,
        this.player.recentFrames()
      )
      const first = (this.written - n) % this.history.length
      const size = Math.min(n, this.history.length - first)
      samples.set(this.history.subarray(first, first + size))
      if (size < n) samples.set(this.history.subarray(0, n - size), size)
      this.take = { id, samples, at: n }
      this.finish()
    }

    finish() {
      const { id, samples, at } = this.take
      this.take = null
      this.port.postMessage({ type: 'capture', id, samples: samples.subarray(0, at), done: true }, [
        samples.buffer
      ])
    }

    process(inputs, outputs) {
      this.inbox.advance(scope.currentFrame)
      const [left, right] = outputs[0]
      this.player.render(left, right)
      const take = this.take
      let head = this.written % this.history.length
      for (let i = 0; i < left.length; i++) {
        const sample = (left[i] + right[i]) * 0.5
        this.history[head++] = sample
        if (head === this.history.length) head = 0
        if (take && take.at < take.samples.length) take.samples[take.at++] = sample
      }
      this.written += left.length
      if (take && take.at === take.samples.length) this.finish()
      if (this.frame && scope.currentFrame >= this.next) {
        this.next = scope.currentFrame + scope.sampleRate / 30
        this.player.info(this.publish)
      }
      return true
    }
  }
  scope.registerProcessor('knf-voice-drum', Processor)
}
