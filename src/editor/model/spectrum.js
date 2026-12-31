import { math } from '../../host/wasm/module.js'
import { defs } from '../../knf/patch/catalog.js'

const audible = 0.00025
export const frequencyAt = (x) => 20 * 1000 ** x
export const frequencyPosition = (hz) => Math.log(hz / 20) / Math.log(1000)

// a peak can be much narrower than one display column. use its measured
// position for listening and editing, with the column centre as a fallback.
function peakAt(data, i, input) {
  const hz = input ? data.inputHz : data.outputHz
  return hz?.[i] || frequencyAt(i / (data.output.length - 1))
}

export function strongestPeak(data, input = false) {
  const levels = input ? data?.input : data?.output
  if (!levels?.length) return frequencyAt(0.5)
  const level = Math.max(...levels)
  return level >= audible ? peakAt(data, levels.indexOf(level), input) : frequencyAt(0.5)
}

// walk the trace on the side being heard. ignore ripples below the noise
// floor and the side lobes of a single loud tone.
export function stepPeak(data, hz, direction, input = false) {
  const values = input ? data?.input : data?.output
  if (!values || values.length < 2 || !direction) return hz
  const floor = Math.max(audible, Math.max(...values) * 0.006)
  const end = values.length - 1
  const index = Math.round(frequencyPosition(hz) * end)
  for (let i = index + direction; i >= 0 && i <= end; i += direction) {
    const level = values[i]
    if (level < floor || level <= (values[i - 1] ?? 0) || level < (values[i + 1] ?? 0)) continue
    return peakAt(data, i, input)
  }
  return hz
}

// store the scale at the moment of the strike. after the key is up the
// frozen trace can still set the base pitch for that same note.
export function pitchOffset(field, note, read) {
  const m = field.node
  const follow = 'key' in m ? math.keyRatio(note, read('key')) : 1
  const root = defs[m.kind][field.key].ratioBase
  if (root) {
    // ratios move additively, pitches move in octaves.
    return {
      scale: (follow * read(root)) / field.alternate().to(1),
      offset: read(field.key) - field.value
    }
  }
  return { scale: (follow * read(field.key)) / field.value, offset: 0 }
}

export function pitchAt(field, hz, measured) {
  const other = field.alternate?.()
  const base = hz / (measured?.scale ?? 1)
  const value = (other?.unit === 'Hz' ? other.from(base) : base) - (measured?.offset ?? 0)
  if (!Number.isFinite(value) || value < field.min || value > field.max) return
  return field.clamp(value)
}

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
    this.sounding = peak >= audible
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
