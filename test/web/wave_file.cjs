'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
require('./setup.cjs')
const { waveFile, waveRate } = require('../../src/host/wave.js')
const { TableCut, rowCounts } = require('../../src/editor/model/table_layout.js')
const { limits } = require('../../src/knf/patch/catalog.js')

function chunk(key, data) {
  const block = Buffer.alloc(8 + data.length + (data.length % 2))
  block.write(key)
  block.writeUInt32LE(data.length, 4)
  data.copy(block, 8)
  return block
}

function fixture({
  format = 1,
  channels = 1,
  bits = 16,
  n = 2048,
  rate = 44100,
  hint,
  signal
} = {}) {
  const header = Buffer.alloc(16)
  const step = bits / 8,
    stride = channels * step
  header.writeUInt16LE(format)
  header.writeUInt16LE(channels, 2)
  header.writeUInt32LE(rate, 4)
  header.writeUInt32LE(rate * stride, 8)
  header.writeUInt16LE(stride, 12)
  header.writeUInt16LE(bits, 14)
  const data = Buffer.alloc(n * stride)
  if (signal)
    for (let i = 0; i < n; i++)
      for (let c = 0; c < channels; c++) {
        const offset = i * stride + c * step
        const value = signal(i, c)
        if (format === 3) data[bits === 32 ? 'writeFloatLE' : 'writeDoubleLE'](value, offset)
        else if (bits === 8) data.writeUInt8(value * 128 + 128, offset)
        else data.writeIntLE(value * 2 ** (bits - 1), offset, step)
      }
  const wav = chunk(
    'RIFF',
    Buffer.concat([
      Buffer.from('WAVE'),
      chunk('JUNK', Buffer.from('odd')),
      chunk('fmt ', header),
      chunk('data', data),
      ...(hint ? [chunk('clm ', Buffer.from(hint))] : [])
    ])
  )
  return wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.length)
}

test('wavetable boundaries are sample indices, independent of browser playback rate', () => {
  for (const [format, bits] of [
    [1, 8],
    [1, 16],
    [1, 24],
    [1, 32],
    [3, 32],
    [3, 64]
  ]) {
    const bytes = fixture({
      format,
      bits,
      rate: 22050,
      n: 16384,
      hint: '0512 abc',
      signal: (i) => ((i % 13) - 7) / 8
    })
    assert.equal(waveRate(bytes), 22050)
    const file = waveFile(bytes, 'Square')
    const cut = new TableCut(file)
    assert.equal(cut.size, 512)
    assert.equal(new TableCut(waveFile(bytes, 'Square-WT64')).size, 64)
    const frames = cut.build()[0].frames
    assert.equal(frames.length, 32)
    assert.equal(frames[17].samples[14], (((17 * 512 + 14) % 13) - 7) / 8)
    assert.equal(frames.at(-1).at, 1)
  }
})

test('a bounded cut can become a rectangular surface or two phase-preserving stereo rows', () => {
  const file = waveFile(
    fixture({
      channels: 2,
      n: 512 * 367,
      signal: (i, c) => (c ? -1 : 1) * ((Math.floor(i / 512) + 1) / 512)
    }),
    'Reed-WT512'
  )
  const cut = new TableCut(file)
  assert.deepEqual(rowCounts(12), [1, 2, 3, 4, 6, 12])
  assert.equal(cut.count, limits.tableFrames)
  cut.from(291)
  cut.through(302)
  cut.rows = 3
  const rows = cut.build()
  assert.equal(rows.length, 3)
  assert.equal(rows[1].at, 0.5)
  assert.equal(rows[1].frames[2].samples[61], 298 / 512)
  cut.channelMode('split')
  const [a, b] = cut.build()
  assert.equal(a.frames[2].samples[4], -b.frames[2].samples[4])
  assert.equal(b.frames.at(-1).samples[0], -303 / 512)
  cut.channelMode('sum')
  assert.ok(cut.build().every((row) => row.frames.every((f) => f.samples.every((x) => x === 0))))
  cut.channelMode('split')
  cut.period(64)
  assert.equal(cut.count, limits.tableFrames)
  cut.from(cut.total - 2)
  assert.equal(cut.build()[0].frames.length, 2)
})

test('bad WAV samples and incomplete periods cannot replace a table', () => {
  const bytes = fixture()
  assert.throws(() => waveFile(bytes.slice(0, 48), 'Cut'))
  assert.throws(() => waveFile(fixture({ format: 7 }), 'Codec'))
  assert.throws(() => new TableCut(waveFile(fixture({ n: 512 - 1 }), 'Short')))
  for (const value of [2, Infinity, NaN]) {
    const file = waveFile(fixture({ format: 3, bits: 32, signal: () => value }), 'Level')
    assert.throws(() => new TableCut(file).build())
  }
})
