import { limits } from '../../knf/patch/catalog.js'
import { clamp } from './patch.js'
import { spaced } from './wavetable.js'

export function rowCounts(count) {
  const result = []
  for (let i = 1; i <= count; i++) if (count % i === 0) result.push(i)
  return result
}

export function layout(waves, height) {
  if (
    !waves.length ||
    waves.length > limits.tableFrames ||
    !Number.isInteger(height) ||
    height < 1 ||
    waves.length % height
  )
    throw Error('Choose equal rows of complete cycles')
  const width = waves.length / height
  return Array.from({ length: height }, (_, i) => ({
    at: i / Math.max(1, height - 1),
    frames: spaced(waves.slice(i * width, (i + 1) * width))
  }))
}

// indices are zero-based throughout. both ends of the cut are audible.
export class TableCut {
  constructor(file) {
    this.source = file
    this.sizes = []
    for (let n = limits.tableMinSamples; n <= limits.tableSamples; n *= 2) {
      if (file.length % n === 0) this.sizes.push(n)
    }
    if (!this.sizes.length)
      throw Error('Choose a WAV with complete cycles · drop one cycle on the drawing')
    this.channel = file.channels === 2 ? 'left' : 'mono'
    this.period(this.sizes.includes(file.size) ? file.size : this.sizes.at(-1))
  }

  get total() {
    return this.source.length / this.size
  }
  get capacity() {
    return this.channel === 'split' ? limits.tableFrames / 2 : limits.tableFrames
  }
  get width() {
    return this.last - this.first + 1
  }
  get height() {
    return this.channel === 'split' ? 2 : this.rows
  }
  get count() {
    return this.channel === 'split' ? this.width * 2 : this.width
  }

  period(n) {
    if (!this.sizes.includes(n)) throw Error('Incomplete cycle')
    this.size = n
    this.rows = 1
    this.first = 0
    this.last = Math.min(this.total, this.capacity) - 1
  }

  from(i) {
    const width = this.width
    this.first = clamp(Math.round(i), 0, this.total - 1)
    this.through(this.first + width - 1)
  }

  through(i) {
    this.last = clamp(
      Math.round(i),
      this.first,
      Math.min(this.total, this.first + this.capacity) - 1
    )
    if (this.width % this.rows) this.rows = 1
  }

  channelMode(name) {
    this.channel = name
    this.through(this.last)
  }

  read(i, channel = this.channel) {
    return this.source.cycle(i * this.size, this.size, channel)
  }

  build() {
    const waves = []
    const channels = this.channel === 'split' ? ['left', 'right'] : [this.channel]
    for (const channel of channels)
      for (let i = this.first; i <= this.last; i++) waves.push(this.read(i, channel))
    return layout(waves, this.height)
  }
}
