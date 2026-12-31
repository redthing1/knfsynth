'use strict'
const test = require('node:test')
const { partialKit } = require('./support/partials.cjs')
const assert = require('node:assert/strict')
const { library, engine: makePlayer } = require('./setup.cjs')
const {
  addMod,
  route,
  replace,
  addPart,
  addPad,
  insert
} = require('../../src/editor/model/compose.js')
const { media, validate } = require('../../src/editor/model/material.js')
const { copy: clone } = require('../../src/editor/model/patch.js')
const { build } = require('../../src/editor/model/create.js')
const { translate } = require('../../src/editor/model/translate.js')
const { asVoice, asDrum } = translate

function* sounds(device) {
  for (const entry of library.values()) {
    if (entry.device !== device) continue
    const { patch, other } = entry.open()
    yield patch
    if (other) yield other
  }
}

// restart resets both clocks and seeds, so each comparison can reuse the wasm instance.
const engine = makePlayer(48000)

function play(p, key, velocity = 108, pad = '', alt = false) {
  const frames = 24000
  engine.message({ type: 'program', patch: p, restart: true })
  engine.message({ type: 'on', id: 'hit', key, pad, alt, v: velocity })
  const out = [new Float32Array(frames), new Float32Array(frames)]
  for (let i = 0; i < frames; i += 128)
    engine.render(out[0].subarray(i, i + 128), out[1].subarray(i, i + 128))
  return out
}

function compare(a, b, label) {
  let peak = 0
  for (let k = 0; k < 2; k++)
    for (let i = 0; i < a[k].length; i++) peak = Math.max(peak, Math.abs(a[k][i] - b[k][i]))
  assert.equal(peak, 0, label)
}

for (const p of sounds('Drum')) {
  test(p.name + ' keeps each pad and stroke at velocity boundaries', () => {
    const before = clone(p)
    for (const d of p.pads)
      for (const alt of [false, true]) {
        const { patch: q, limited } = asVoice(p, d.id, alt)
        assert.equal(limited, false)
        assert.equal(q.device, 'Voice')
        assert.equal(q.pads.length, 0)
        assert.equal(q.parts.length, p.parts.filter((b) => b.pad === d.id).length)
        assert.equal(q.seq.events[0].key, d.note)
        const velocities = new Set([62, 113])
        for (const part of p.parts.filter((b) => b.pad === d.id)) {
          if (part.velLow > 1) velocities.add(part.velLow - 1).add(part.velLow)
          if (part.velHigh < 127) velocities.add(part.velHigh).add(part.velHigh + 1)
        }
        for (const v of velocities) {
          compare(
            play(p, d.key, v, d.id, alt),
            play(q, d.note, v),
            p.name + ' · ' + d.name + ' · ' + alt + ' · ' + v
          )
        }
      }
    assert.deepEqual(p, before)
  })
}

test('pad pitch movement survives extraction into a layered voice', () => {
  const p = build('Bell', 'Drum')
  const pad = addPad(p, 'Bell', 39)
  pad.note = 65
  addPart(p, 'osc', 'Low', pad.id)
  addPart(p, 'osc', 'High', pad.id, {}, { pitch: 7 })
  const mod = addMod(p, 'macro', 'Lift', { value: 50 })
  const link = route(p, mod, pad, 'note', 5)
  const { patch: q } = asVoice(p, pad.id, false)
  assert.equal(q.links[0].id, link.id)
  assert.deepEqual(q.links.map((l) => l.to), q.parts.map((b) => b.amp.id))
  compare(play(p, pad.key, 95, pad.id), play(q, pad.note, 95), 'same root and modulation')
})

test('extracting a pad keeps the trim but never ducks from a missing kick', () => {
  const p = build('Pump', 'Drum')
  const kick = addPad(p, 'Kick', 36)
  const bass = addPad(p, 'Bass', 40)
  const key = addPart(p, 'osc', 'Thump', kick.id)
  addPart(p, 'osc', 'Bass', bass.id)
  const fx = insert(p, null, 'compressor', {
    listen: key.id,
    threshold: -42,
    ratio: 6,
    a: 0.2,
    trim: -5,
    mix: 75
  })
  const depth = addMod(p, 'macro', 'Depth', { value: 100 })
  route(p, depth.id, fx, 'ratio', 3)
  for (const pad of [kick, bass]) {
    const { patch } = asVoice(p, pad.id, false)
    const [kept] = patch.bus
    assert.equal(kept.listen, pad === bass ? '' : key.id)
    assert.equal(kept.ratio, fx.ratio)
    assert.deepEqual(patch.links, p.links)
    compare(play(p, pad.key, 105, pad.id), play(patch, pad.note, 105), pad.name)
  }
})

test('an imprint with a missing key can be reconnected after a model change', () => {
  const p = build('Follow', 'Drum')
  const kick = addPad(p, 'Kick', 36)
  const bass = addPad(p, 'Bass', 40)
  const key = addPart(p, 'osc', 'Thump', kick.id)
  const tone = addPart(p, 'osc', 'Bass', bass.id)
  const fx = insert(p, null, 'imprint', { listen: key.id, depth: 90 })
  const { patch } = asVoice(p, bass.id, false)
  const [kept] = patch.bus
  assert.equal(kept.listen, '')
  compare(play(p, bass.key, 110, bass.id), play(patch, bass.note, 110), bass.name)

  replace(p, fx, 'drive')
  const { patch: second } = asVoice(p, bass.id, false)
  const [restored] = second.bus
  replace(second, restored, 'imprint')
  assert.equal(restored.listen, '')
  restored.listen = tone.id
  kept.listen = tone.id
  validate(second)
  compare(play(second, bass.note), play(patch, bass.note), 'Reconnected')
})

test('a soft re-strike keeps its timing through a pad and back to keys', () => {
  const p = build('Bells')
  addPart(p, 'osc', 'Bell', '', { shape: 0 }, { d: 650, s: 78 })
  p.main.restrike = 64
  p.main.cutAt = 104
  p.views = [{ name: 'Touch', pad: '', fields: ['main.restrike', 'main.cutAt'] }]
  const kit = asDrum(p, 60)
  const pad = kit.pads[0]
  const keys = asVoice(kit, pad.id, false).patch
  assert.deepEqual(kit.views[0].fields, [pad.id + '.restrike', pad.id + '.cutAt'])
  assert.deepEqual(keys.views, p.views)
  assert.equal(keys.main.restrike, 64)
  assert.equal(keys.main.cutAt, 104)

  function pair(patch, v) {
    const player = makePlayer(48000)
    player.message({ type: 'program', patch, restart: true })
    const note = (id, velocity) => player.message({ type: 'on', key: 60, v: velocity, id })
    const out = [new Float32Array(8192), new Float32Array(8192)]
    note('ring', 107)
    player.render(out[0].subarray(0, 1024), out[1].subarray(0, 1024))
    note('touch', v)
    player.render(out[0].subarray(1024), out[1].subarray(1024))
    return out
  }
  for (const hit of [52, 104]) {
    const start = pair(p, hit)
    compare(start, pair(kit, hit), 'on pad')
    compare(start, pair(keys, hit), 'back on keys')
  }
  pad.choke = 'Bell'
  pad.cutTime = 31
  assert.equal(asVoice(kit, pad.id, false).patch.main.restrike, 31)
  pad.chokeMode = 'receive'
  assert.equal(asVoice(kit, pad.id, false).patch.main.restrike, 0)
})

test('A recording follows new keys, with its original speed at the pad’s sounding note', () => {
  const p = library.get('hold').open().patch,
    d = p.pads[1]
  d.note = 44
  p.main.tune = 3
  const q = asVoice(p, d.id, true).patch
  for (const b of q.parts) {
    assert.equal(b.sources[0].root, 47)
    assert.equal(b.sources[0].track, 100)
    assert.equal(b.amp.length, 95)
  }
  const a = play(q, 44)
  compare(a, play(p, d.key, 108, d.id, true), 'root')
  assert.notDeepEqual(a, play(q, 56))
  assert.deepEqual(media.open(media.pack(q)).patch, q)
})

test('Playing a pad on keys resolves local settings of parked variants without dropping their routes', () => {
  const p = partialKit(),
    d = p.pads[0],
    b = p.parts[0],
    m = b.sources[0]
  const mod = addMod(p, 'macro', 'Weight'),
    l = route(p, mod, m, 'tune', 1)
  p.local[d.id + 'B'][l.id + '.amount'] = 2
  p.local[d.id + 'B'][m.id + '.tune'] = 0.562
  replace(p, m, 'osc')
  const q = asVoice(validate(p), d.id, true).patch
  assert.equal(q.mods[0].name, 'Weight')
  const copy = q.parts[0].sources[0]
  replace(q, copy, 'bank')
  validate(q)
  assert.equal(copy.tune, 0.562)
  assert.equal(q.links[0].amount, 2)
  assert.deepEqual(q.local, {})
  assert.equal(m.kind, 'osc')
})

test('Any Voice can become a single independent pad at the played key', () => {
  for (const p of sounds('Voice')) {
    const original = clone(p)
    const key = p.seq.events[0]?.key ?? 43
    const q = asDrum(p, key)
    assert.equal(q.pads.length, 1)
    assert.equal(q.pads[0].note, key)
    assert.equal(q.pads[0].key, key)
    assert.deepEqual(
      q.parts.map((b) => b.pad),
      q.parts.map(() => q.pads[0].id)
    )
    compare(play(p, key), play(q, key, 108, q.pads[0].id), p.name)
    q.parts[0].amp.a += 2
    assert.deepEqual(p, original)
  }
})

test('Converting a split leaves the other paths visible but turned off, preserves strip fields and prevents an empty copy', () => {
  const p = library.get('crowded').open().patch
  p.parts[0].keyHigh = 40
  for (const b of p.parts.slice(1)) b.keyLow = 60
  const q = asDrum(p, 64)
  assert.equal(q.parts[0].on, 0)
  assert.equal(q.parts[1].on, 1)
  assert.equal(q.views[0].pad, q.pads[0].id)
  assert.deepEqual(q.views[0].fields, p.views[0].fields)
  assert.throws(() => asDrum(p, 50), /key ranges/)
  assert.throws(() => asVoice(q, 'none'), /Choose/)
  const v = asVoice(q, q.pads[0].id).patch
  assert.deepEqual(v.views, p.views)
})

test('Copying a blended key to a pad keeps the balance of the two layers', () => {
  const p = library.get('init').open().patch
  const lower = p.parts[0],
    upper = addPart(p, 'osc', 'Upper')
  lower.keyHigh = upper.keyLow = 45
  lower.keyFade = upper.keyFade = 1
  const kit = asDrum(p, 45)
  compare(play(p, 45), play(kit, 45, 108, kit.pads[0].id), 'blended key')
  const voice = asVoice(kit, kit.pads[0].id)
  for (const b of voice.patch.parts) assert.equal(b.keyFade, 0)
})
