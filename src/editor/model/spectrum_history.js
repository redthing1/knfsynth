// retain the last two seconds of audible frames. the audio clock can jump
// when a new patch arrives, and a long rest should leave the last hit intact.
export class SpectrumHistory {
  frames = []
  index = -1
  sounding = false

  get selected() {
    return this.frames[this.index]
  }

  get length() {
    return this.frames.length
  }

  get span() {
    return this.length < 2 ? 0 : this.frames.at(-1).time - this.frames[0].time
  }

  position(index) {
    if (!this.span) return 1
    return (this.frames[index].time - this.frames[0].time) / this.span
  }

  // pause follows a held note. after a rest, start at the strongest part of the hit.
  get pauseIndex() {
    if (this.sounding || !this.length) return this.length - 1
    let best = 0
    for (let i = 1; i < this.length; ++i) {
      if (this.frames[i].peak > this.frames[best].peak) best = i
    }
    return best
  }

  append(time, data) {
    if (this.selected || !Number.isFinite(time)) return false
    const last = this.frames.at(-1)
    let peak = 0
    for (let i = 0; data && i < data.input.length; i++) {
      peak = Math.max(peak, data.input[i], data.output[i])
    }
    this.sounding = peak >= 0.00025
    if (!this.sounding || last?.time === time) return false

    if (last && (time < last.time || time - last.time > 0.35)) this.frames.length = 0
    this.frames.push({ time, data, peak })
    while (this.span > 2 || this.length > 128) this.frames.shift()
    return true
  }

  at(x) {
    if (!this.length) return -1
    const time = this.frames[0].time + this.span * x
    let i = 0
    while (i + 1 < this.length && time > 0.5 * (this.frames[i].time + this.frames[i + 1].time)) ++i
    return i
  }

  select(index) {
    this.index = Math.max(-1, Math.min(this.length - 1, index))
    return this.selected
  }
}
