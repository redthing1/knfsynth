'use strict'

const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const M = require('./web/setup.cjs')
const reader = process.argv[2]

function native(data, rate, block, frames) {
  return spawnSync(reader, [rate, block, frames].map(String), {
    input: data,
    maxBuffer: 8 * frames + 65536
  })
}

function compare(name, data, rate, block) {
  const frames = Math.round(rate * 1.25) + 3
  const result = native(data, rate, block, frames)
  assert.equal(result.status, 0, name + ' ' + (result.error || result.stderr))
  const bytes = result.stdout
  assert.equal(bytes.length, 8 * frames)
  const nativeAudio = new Float32Array(bytes.buffer, bytes.byteOffset, 2 * frames)

  const file = M.media.open(JSON.parse(data))
  const player = M.engine(rate)
  player.message({ type: 'program', patch: file.second ? file.other : file.patch, restart: true })
  player.message({ type: 'loop', play: true })
  const output = new Float32Array(2 * frames)
  player.render(output.subarray(0, frames), output.subarray(frames))

  let peak = 0,
    error = 0
  for (let i = 0; i < output.length; i++) {
    peak = Math.max(peak, Math.abs(output[i]))
    error = Math.max(error, Math.abs(output[i] - nativeAudio[i]))
  }
  assert.ok(peak > 0, name + ' produced no signal')
  assert.ok(error < 2e-6, `${name} · ${rate} Hz · ${block} frames · peak error ${error}`)
  return error
}

function reject(file, reason) {
  const response = native(JSON.stringify(file), 48000, 128, 256)
  assert.equal(response.status, 1)
  assert.match(String(response.stderr), reason)
  assert.equal(response.stdout.length, 0)
}

let count = 0,
  worst = 0
for (const group of ['voice', 'drum']) {
  const directory = path.join(__dirname, '../library', group)
  for (const name of fs.readdirSync(directory).sort()) {
    if (!name.endsWith('.knf.json')) continue
    const bytes = fs.readFileSync(path.join(directory, name), 'utf8')
    const file = JSON.parse(bytes)
    const inputs = [bytes]
    if (file.sides) inputs.push(JSON.stringify({ ...file, active: 1 - file.active }))
    for (const input of inputs) {
      worst = Math.max(worst, compare(name, input, 48000, 127))
      count++
    }
  }
}
console.log(`${count} factory sounds · maximum native / web difference ${worst}`)

const saved = require('./patches.cjs').editedKit()
for (const active of [0, 1]) {
  saved.active = active
  const bytes = JSON.stringify(saved)
  compare('edited A/B', bytes, 44100, 64)
  compare('edited A/B', bytes, 96000, 512)
}
const missing = M.copy(saved)
missing.recordings = missing.recordings.filter((r) => r.id !== 'deepTap')
reject(missing, /Missing/)
const malformed = M.copy(saved)
malformed.sides[0].parts[1].sources[0].variants.take.asset.id = ''
reject(malformed, /Invalid/)
reject({ ...saved, active: 2 }, /Invalid/)
reject({ ...saved, recordings: [...saved.recordings, saved.recordings[0]] }, /Duplicate/)

function automate(input) {
  const expected = M.copy(input)
  const patch = expected.sides?.[expected.active] ?? expected
  const body = { ...input }
  delete body.recordings
  const result = spawnSync(process.argv[3], [patch.device], {
    input: JSON.stringify(input) + '\n' + JSON.stringify(body),
    maxBuffer: M.limits.fileBytes
  })
  assert.equal(result.status, 0, String(result.stderr))
  patch.main.level = -11.25
  patch.main.tune = -1
  M.lookup(patch, patch.automation[0]).value = 64.25
  const actual = JSON.parse(result.stdout)
  assert.deepEqual(actual, expected)
  const sound = M.media.open(actual)
  assert.equal(M.lookup(sound.second ? sound.other : sound.patch, patch.automation[0]).value, 64.25)
  compare('host automation', result.stdout, 48000, 211)
}

automate(M.library.get('undertow').open().patch)
automate(saved)
console.log('Native edits survived browser recall, including an A/B kit with parked recordings')
