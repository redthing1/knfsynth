'use strict'
const { renderNote, math } = require('../setup.cjs')
const rate = 48000,
  key = 57
const size = 32768,
  start = 14336
const prepare = (interval) =>
  [[key], [key + interval], [key, key + interval]].map((keys) => ({
    rate,
    keys,
    frames: start + size + 1024
  }))
const db = (v) => 20 * Math.log10(Math.max(1e-8, v))
const rms = (data) =>
  Math.sqrt(data.subarray(start, start + size).reduce((s, v) => s + v * v, 0) / size)
const window = Float64Array.from({ length: size }, (_, j) => 1 - Math.cos((2 * Math.PI * j) / size))
function amplitude(data, hz) {
  let a = 0,
    b = 0
  const speed = (2 * Math.PI * hz) / rate
  for (let j = 0; j < size; j++) {
    const v = data[start + j] * window[j]
    a += v * Math.cos(j * speed)
    b += v * Math.sin(j * speed)
  }
  return (Math.hypot(a, b) * 2) / size
}
// The plot uses FFT bins. The numerical readout above uses the actual
// test frequency, which rarely falls at a bin centre.
function spectrum(data, limit = 1000) {
  const x = new Float64Array(size),
    y = new Float64Array(size)
  for (let i = 0, j = 0; i < size; i++) {
    x[j] = data[i + start] * window[i]
    for (let k = size / 2; k >= 1; k >>= 1) {
      j ^= k
      if (j & k) break
    }
  }
  for (let n = 2; n <= size; n *= 2) {
    const c = Math.cos((2 * Math.PI) / n),
      d = -Math.sin((2 * Math.PI) / n)
    for (let i = 0; i < size; i += n) {
      let a = 1,
        b = 0
      for (let j = i; j < i + n / 2; j++) {
        const k = j + n / 2
        const rx = a * x[k] - b * y[k],
          ry = b * x[k] + a * y[k]
        x[k] = x[j] - rx
        y[k] = y[j] - ry
        x[j] += rx
        y[j] += ry
        const old = a
        a = c * a - d * b
        b = c * b + d * old
      }
    }
  }
  return Array.from({ length: 1 + Math.floor((size * limit) / rate) }, (_, i) =>
    db((Math.hypot(x[i], y[i]) * (i ? 2 : 1)) / size)
  )
}
function compare(patch, interval = 6, notes = prepare(interval).map((n) => renderNote(patch, n))) {
  const [low, high, both] = notes
  const sum = low.map((x, i) => x + high[i])
  const residue = both.map((x, i) => x - sum[i])
  const root = math.hz(key + patch.main.tune),
    top = math.hz(key + interval + patch.main.tune)
  const diff = top - root
  return {
    root,
    top,
    diff,
    low,
    high,
    both,
    sum,
    residue,
    level: db(rms(residue)),
    relative: db(rms(residue) / Math.max(1e-8, rms(both))),
    beat: db(amplitude(both, diff))
  }
}

module.exports = { compare, amplitude, rms, spectrum, size, rate }
