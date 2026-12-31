'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { spawnSync } = require('node:child_process')
const os = require('node:os')
const path = require('node:path')
const { engine: makePlayer, library } = require('../web/setup.cjs')
const { defs } = require('../../src/knf/patch/catalog.js')
const { Parameter } = require('../../src/editor/fabric/parameter.js')
const { addMod, route } = require('../../src/editor/model/compose.js')
const { media } = require('../../src/editor/model/material.js')
const { lookup, copy } = require('../../src/editor/model/patch.js')
const { midiPort } = require('../../src/host/wasm/midi.js')
const { editedKit } = require('../patches.cjs')

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'knf-clap-'))
const save = (name, contents) => fs.writeFileSync(path.join(work, name), contents)
const read = (name) => fs.readFileSync(path.join(work, name))
const json = (name) => JSON.parse(read(name))

// Run one score through both adapters. The test host feeds CLAP events at
// their sample offsets in uneven blocks. WebAssembly uses 128-frame blocks.
function perform(file, rate, key, phrase = []) {
  const patch = file.sides?.[file.active] ?? file
  const name = 'KNF ' + patch.device
  save(name + '.knf.json', JSON.stringify(file))
  const frames = (phrase.at(-1)?.[0] || 0) + 19403
  const audio = new Float32Array(2 * frames)
  const generated = []
  const engine = makePlayer(rate, (m) => {
    if (m.type === 'generated') generated.push(m)
  })
  const send = engine.message
  const midi = midiPort(1, {
    press: (id, key, v, channel) => send({ type: 'on', id, key, v, channel }),
    release: (id, cut) => send({ type: 'off', id, cut }),
    pressure: (value) => send({ type: 'pressure', value: value / 127 }),
    keyPressure: (id, value) => send({ type: 'keyPressure', id, value }),
    keySustain: (id) => send({ type: 'keySustain', id }),
    bend: (value) => send({ type: 'bend', value })
  })

  patch.main.level = -8.25
  send({ type: 'program', patch, restart: true })
  const events = [
    [11, 'transport', -1, 123, 0.0001],
    [37, 'pressure', 41, -1, 0.375],
    [37, 'tuning', 41, -1, -0.625],
    [37, 'on', 41, key, 94],
    [113, 'value', 101, 0, 13],
    [116, 'on', 42, key, 118],
    [189, 'midi', 0xe0, 0, 88],
    [301, 'midi', 0xd0, 74, 0],
    [422, 'pressure', 42, key, 0.875],
    [422, 'tuning', 42, key, 1.125],
    [489, 'tuning', 41, -1, 0],
    [785, 'off', 41, key, 0],
    [1047, 'value', 101, 0, 81.25],
    [1541, 'transport', 19, 92, 0],
    [2077, 'cut', 42, key, 0],
    [2901, 'midi', 0xb0, 64, 127],
    [3233, 'midi', 0x90, key, 91],
    [3308, 'midi', 0xa0, key, 29],
    [3477, 'midi', 0x80, key, 0],
    [3610, 'value', 101, 0, 64.25],
    [5001, 'midi', 0xb0, 64, 0],
    ...phrase
  ]
  save(name + '.events', [rate + ' ' + frames, ...events.map((row) => row.join(' '))].join('\n'))
  let cursor = 0
  function until(end) {
    engine.render(audio.subarray(cursor, end), audio.subarray(frames + cursor, frames + end))
    cursor = end
  }
  // the CLAP host can send expression first. the web keyboard needs the key's handle.
  const expression = { pressure: 'keyPressure', tuning: 'keyTuning' }
  events.sort((a, b) => a[0] - b[0] || (a[1] in expression) - (b[1] in expression))
  for (const [at, type, a, b, c] of events) {
    until(at)
    if (type === 'midi') midi(a, b, c)
    else if (type === 'transport')
      send({ type, beat: a / 16, seconds: a / 8, bpm: b, increment: c, playing: true })
    else if (type === 'value') {
      const [id, key = 'value'] = patch.automation[a - 101].split('.')
      const target = lookup(patch, id)
      const value = new Parameter(defs[target.kind][key]).at(c / 100)
      target[key] = value
      send({ type: 'panel', changes: [{ id, key, value }] })
    } else if (type === 'on') send({ type, id: String(a), key: b, v: c })
    else if (type in expression) send({ type: expression[type], id: String(a), value: c })
    else send({ type: 'off', id: String(a), cut: type === 'cut' })
  }
  until(frames)
  return { name, file, audio, generated }
}

function compare({ name, file, audio }) {
  assert.deepEqual(json(name + '.state'), file)
  const bytes = read(name + '.f32')
  assert.equal(bytes.length, audio.byteLength)
  const actual = new Float32Array(bytes.buffer, bytes.byteOffset, audio.length)
  let peak = 0,
    error = 0
  for (let i = 0; i < audio.length; i++) {
    peak = Math.max(peak, Math.abs(actual[i]))
    error = Math.max(error, Math.abs(actual[i] - audio[i]))
  }
  assert.ok(peak > 0 && error < 2e-6, name + ' peak ' + peak + ' / error ' + error)
  const preset = file.sides?.[file.active] ?? file
  if (preset.device === 'Drum') {
    const labels = preset.pads.map((pad) => pad.key + '\t' + pad.name + '\n').join('')
    assert.equal(read(name + '.keys').toString(), labels)
  }
  console.log(preset.name + ' · timed events and state match · max error ' + error)
}

function run(voice, drum) {
  const result = spawnSync(process.argv[2], [process.argv[3]], { cwd: work })
  assert.equal(result.status, 0, String(result.error || result.stderr))
  compare(voice)
  compare(drum)
}

try {
  const bass = library.get('undertow').open().patch
  bass.mods.find((m) => m.kind === 'lfo').clock = 3
  const slow = addMod(bass, 'lfo', 'Swell', { clock: 4, rate: 1.25 })
  route(bass, slow, bass.parts[0].amp, 'level', 5)
  route(bass, 'pressure', bass.parts[0].amp, 'level', -18)
  const voice = perform(bass, 48000, 32)
  const kit = editedKit()
  kit.active = 1
  const [snare, , tip] = kit.sides[1].pads
  Object.assign(snare, { choke: 'Wire', chokeMode: 'receive', cutAt: 96 })
  Object.assign(tip, { choke: 'Wire', chokeMode: 'send' })
  const drum = perform(kit, 44100, snare.key, [
    [5521, 'midi', 0x91, tip.key, 48],
    [5600, 'midi', 0x92, snare.key, 95],
    [7107, 'on', 53, snare.key, 97],
    [7107, 'on', 54, tip.key, 108]
  ])

  run(voice, drum)
  for (const [key, preset] of library) {
    assert.deepEqual(copy(media.open(json(key + '.factory'))), preset.open(), key)
  }

  // a clock change in a tie, a jump in project time and a held roll.
  const relay = library.get('relay').open().patch
  relay.mods.find((m) => m.kind === 'repeat').clock = 1
  const held = perform(relay, 48000, 36, [
    [6300, 'transport', 0, 120, 0],
    [6300, 'on', 53, 36, 94],
    [6300, 'on', 54, 43, 106],
    [25123, 'transport', 13, 144, 0.000025],
    [63700, 'off', 54, 43, 0],
    [66513, 'transport', 32, 96, 0],
    [95555, 'off', 53, 36, 0]
  ])
  const ghosts = perform(library.get('ghosts').open().patch, 44100, 29, [
    [7500, 'on', 53, 32, 117],
    [24009, 'transport', 20, 111, 0],
    [30251, 'on', 54, 30, 84],
    [30379, 'off', 54, 30, 0],
    [63517, 'off', 53, 32, 0]
  ])
  assert.ok(new Set(held.generated.map((x) => x.key)).size >= 3)
  assert.ok(ghosts.generated.length >= 12)
  run(held, ghosts)

  // printed notes carry their own gates back on a separate channel.
  const incoming = (id, channel) => {
    const p = library.get(id).open().patch
    p.mods.find((m) => m.kind === 'repeat').channel = channel
    return p
  }
  const reply = perform(incoming('relay', 2), 48000, 36, [
    [6000, 'midi', 0x90, 43, 103],
    [6793, 'midi', 0x91, 60, 83],
    [10007, 'midi', 0xb1, 64, 127],
    [11630, 'midi', 0x81, 60, 0],
    [27711, 'midi', 0xb1, 64, 0],
    [40753, 'midi', 0x80, 43, 0]
  ])
  const roll = perform(incoming('ghosts', 16), 44100, 29, [
    [5513, 'midi', 0x9f, 32, 104],
    [6817, 'midi', 0x8f, 32, 0],
    [7391, 'midi', 0x9f, 32, 67],
    [8004, 'midi', 0x8f, 32, 0]
  ])
  assert.equal(reply.generated.length + roll.generated.length, 0)
  run(reply, roll)

  // a short MIDI replacement inside a held chord leaves the other steps live.
  const keys = incoming('skein', 3)
  const rule = keys.mods.find((m) => m.kind === 'repeat')
  rule.playback = 0
  const [filter] = keys.parts[0].fx
  filter.poles = 2.5
  keys.automation.push(rule.id + '.playback', filter.id + '.cut', filter.id + '.poles')
  const answer = perform(keys, 48000, 45, [
    [5300, 'transport', 0, 120, 0],
    [5300, 'midi', 0x90, 45, 97],
    [5300, 'midi', 0x90, 52, 99],
    [5300, 'midi', 0x90, 60, 91],
    [9215, 'value', 104, 0, 50],
    [14101, 'value', 103, 0, 100],
    [14217, 'value', 105, 0, 0],
    [15200, 'midi', 0x92, 67, 106],
    [23178, 'value', 105, 0, 16.25],
    [25000, 'midi', 0x82, 67, 0],
    [26851, 'value', 103, 0, 0],
    [45227, 'value', 104, 0, 0],
    [53000, 'midi', 0x80, 45, 0],
    [53000, 'midi', 0x80, 52, 0],
    [53000, 'midi', 0x80, 60, 0]
  ])
  assert.ok(answer.generated.some((hit) => hit.frame < 14101))
  assert.ok(answer.generated.some((hit) => hit.frame >= 26851))
  assert.ok(!answer.generated.some((hit) => hit.frame >= 14101 && hit.frame < 26851))
  run(answer, roll)
} finally {
  fs.rmSync(work, { recursive: true, force: true })
}
