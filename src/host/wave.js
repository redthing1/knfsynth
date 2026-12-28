import { limits } from '../knf/patch/catalog.js'

// share chunk boundaries across ordinary recordings and fixed-period tables.
// unknown metadata may have an odd byte length followed by a pad byte.
function* chunks(bytes) {
  const data = new DataView(bytes)
  const tag = (i) => String.fromCharCode(...new Uint8Array(bytes, i, 4))
  if (bytes.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return
  const end = Math.min(bytes.byteLength, 8 + data.getUint32(4, true))
  for (let i = 12; i + 8 <= end; ) {
    const size = data.getUint32(i + 4, true)
    if (i + 8 + size > end) return
    yield [tag(i), new DataView(bytes, i + 8, size)]
    i += 8 + size + (size % 2)
  }
}

export function waveRate(bytes) {
  for (const [key, view] of chunks(bytes)) {
    if (key === 'fmt ' && view.byteLength >= 16) {
      const rate = view.getUint32(4, true)
      if (rate >= limits.minRate && rate <= limits.maxRate) return rate
      return
    }
  }
}

function reader(format, bits) {
  if (format === 1) {
    if (bits === 8) return (v, i) => (v.getUint8(i) - 128) / 128
    if (bits === 16) return (v, i) => v.getInt16(i, true) / 32768
    if (bits === 24) return (v, i) => (v.getInt16(i + 1, true) * 256 + v.getUint8(i)) / 8388608
    if (bits === 32) return (v, i) => v.getInt32(i, true) / 2147483648
  }
  if (format === 3) {
    if (bits === 32) return (v, i) => v.getFloat32(i, true)
    if (bits === 64) return (v, i) => v.getFloat64(i, true)
  }
  throw Error('Choose a PCM or float WAV')
}

// decoding through an audio context can change the sample count. a wavetable
// has no playback rate here, just exact offsets into one or two channels.
export function waveFile(bytes, title) {
  let header, data, hint
  for (const [key, v] of chunks(bytes)) {
    if (key === 'fmt ') header = v
    if (key === 'data') data = v
    if (key === 'clm ' && v.byteLength >= 4)
      hint = parseInt(String.fromCharCode(...new Uint8Array(bytes, v.byteOffset, 4)), 10)
    if (key === 'uhWT') hint = 2048
  }
  if (!header || header.byteLength < 16 || !data?.byteLength) throw Error('Choose a WAV with audio')
  const id = header.getUint16(0, true)
  const format = id === 0xfffe && header.byteLength >= 40 ? header.getUint16(24, true) : id
  const channels = header.getUint16(2, true)
  const stride = header.getUint16(12, true)
  const bits = header.getUint16(14, true)
  const get = reader(format, bits)
  if (channels !== 1 && channels !== 2) throw Error('Choose a mono or stereo WAV')
  if (stride !== (channels * bits) / 8 || data.byteLength % stride)
    throw Error('Incomplete WAV samples')
  const length = data.byteLength / stride
  const size = Number(/-WT(\d+)$/i.exec(title)?.[1]) || hint

  function cycle(start, n, channel) {
    if (start < 0 || start + n > length) throw Error('Incomplete cycle')
    const samples = new Array(n)
    let energy = 0
    for (let j = 0; j < n; j++) {
      const offset = (start + j) * stride
      const left = get(data, offset)
      let value = left
      if (channels === 2 && channel !== 'left') {
        const right = get(data, offset + bits / 8)
        value = channel === 'right' ? right : (left + right) * 0.5
      }
      samples[j] = value
      energy += value * value
    }
    if (!Number.isFinite(energy)) throw Error('Invalid audio samples')
    if (energy > n * 1.00001) throw Error('Cycle too loud · lower the WAV level')
    return samples
  }
  return { title, channels, length, size, cycle }
}
