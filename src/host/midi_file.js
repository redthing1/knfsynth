;(function (M) {
  'use strict'

  // keep swung edges close to their sample times while following project tempo.
  const resolution = 24000
  const ticks = (beats) => Math.round(beats * resolution)

  function delta(bytes, value) {
    if (!Number.isInteger(value) || value < 0 || value > 0x0fffffff)
      throw Error('MIDI time outside the file range')
    const groups = [value & 127]
    while ((value >>>= 7)) groups.push(128 | (value & 127))
    bytes.push(...groups.reverse())
  }

  function edges(notes) {
    const events = []
    const busy = new Map()
    for (const { start, end, key, velocity } of notes) {
      if (
        !Number.isInteger(key) ||
        key < 0 ||
        key > 127 ||
        !Number.isInteger(velocity) ||
        velocity < 1 ||
        velocity > 127 ||
        !Number.isFinite(end) ||
        end < start
      )
        throw Error('Invalid MIDI note')
      const first = ticks(start)
      const last = Math.max(first + 1, ticks(end))
      if (busy.get(key) > first)
        throw Error('Two notes overlap on the same MIDI key · choose a single key order')
      busy.set(key, last)
      events.push({ tick: first, key, velocity }, { tick: last, key, velocity: 0 })
    }
    // release before retriggering the same pitch on a shared boundary.
    return events.sort((a, b) => a.tick - b.tick || Number(!!a.velocity) - Number(!!b.velocity))
  }

  function midiFile(notes, channel) {
    if (!Number.isInteger(channel) || channel < 1 || channel > 16)
      throw Error('Choose a MIDI channel from 1 to 16')
    if (!notes.length) throw Error('Play a phrase first')
    const track = []
    let now = 0
    for (const { tick, key, velocity } of edges(notes)) {
      delta(track, tick - now)
      now = tick
      track.push((velocity ? 0x90 : 0x80) + channel - 1, key, velocity)
    }
    track.push(0, 0xff, 0x2f, 0)

    // single-track SMF. leave the host's tempo and meter alone.
    const file = new Uint8Array(22 + track.length)
    const header = new DataView(file.buffer)
    header.setUint32(0, 0x4d546864) // MThd
    header.setUint32(4, 6)
    header.setUint16(10, 1)
    header.setUint16(12, resolution)
    header.setUint32(14, 0x4d54726b) // MTrk
    header.setUint32(18, track.length)
    file.set(track, 22)
    return file
  }

  M.midiFile = midiFile
})(KNF.Instruments)
