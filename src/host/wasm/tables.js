import { blendIndex, frameCount, gridOf } from '../../knf/patch/cycles.js'
import { limits } from '../../knf/patch/catalog.js'

// history freezes whole periods. the same samples can then be sent
// again after a knot move or undo without another numeric conversion.
const converted = new WeakMap()
function writePeriod(dest, offset, period) {
  const previous = converted.get(period)
  if (previous) {
    dest.set(previous, offset)
    return
  }
  for (let i = 0; i < period.length; i++) {
    if (typeof period[i] !== 'number') throw Error('Invalid wavetable sample')
    dest[offset + i] = period[i]
  }
  if (Object.isFrozen(period)) converted.set(period, dest.slice(offset, offset + period.length))
}

// a drawing may be changed in place before its turn on the worker.
// freeze only its native input precision, including the double knots.
function tableSource(value) {
  const { blend, rows, group } = gridOf(value)
  const count = frameCount(value)
  const length = rows[0]?.frames[0]?.samples?.length
  if (!count || count > limits.tableFrames || !length || length > limits.tableSamples)
    throw Error('Invalid wavetable')

  if (
    group !== undefined &&
    (!Array.isArray(group) ||
      group.length !== 2 ||
      !Number.isInteger(group[0]) ||
      !Number.isInteger(group[1]) ||
      group[0] < 1 ||
      group[0] > group[1] ||
      group[1] >= length / 2)
  )
    throw Error('Invalid harmonic group')

  const buffer = new ArrayBuffer(count * (16 + 4 * length))
  const positions = new Float64Array(buffer, 0, count * 2)
  const samples = new Float32Array(buffer, positions.byteLength)
  let i = 0,
    last
  for (const row of rows) {
    if (!row.frames.length || row.at === last || typeof row.at !== 'number')
      throw Error('Invalid wavetable row')
    last = row.at
    for (const frame of row.frames) {
      if (
        !Array.isArray(frame.samples) ||
        frame.samples.length !== length ||
        typeof frame.at !== 'number'
      )
        throw Error('Invalid wavetable cycle')
      positions[i * 2] = row.at
      positions[i * 2 + 1] = frame.at
      writePeriod(samples, i++ * length, frame.samples)
    }
  }
  return { buffer, count, length, mode: blendIndex(blend), first: group?.[0], last: group?.[1] }
}

function sameTable(a, b) {
  if (a.mode !== b.mode || a.count !== b.count || a.length !== b.length) return false
  if (a.first !== b.first || a.last !== b.last) return false
  const left = new Uint32Array(a.buffer)
  const right = new Uint32Array(b.buffer)
  for (let i = 0; i < left.length; ++i) if (left[i] !== right[i]) return false
  return true
}

export { tableSource, sameTable }
