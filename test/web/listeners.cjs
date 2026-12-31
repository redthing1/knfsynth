'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { play } = require('./support/stereo.cjs')
const { build } = require('../../src/editor/model/create.js')
const {
  addMod,
  addPad,
  addPart,
  insert,
  replace,
  route
} = require('../../src/editor/model/compose.js')
const { media } = require('../../src/editor/model/material.js')
const { Session } = require('../../src/editor/model/session.js')
const { inputChoice } = require('../../src/editor/model/choices.js')
const { translate } = require('../../src/editor/model/translate.js')

function pair() {
  const p = build('Impact', 'Drum')
  const pad = addPad(p, 'Bell', 48)
  const other = addPad(p, 'Hat', 51)
  const body = addPart(p, 'osc', 'Body', pad.id, { shape: 0 }, { pan: -100, s: 90 })
  const edge = addPart(p, 'noise', 'Edge', pad.id, {}, { pan: 100, s: 88 })
  addPart(p, 'noise', 'Tip', other.id)
  p.main.level = -22
  const level = addMod(p, 'follower', 'Level', { listen: pad.id })
  const comp = insert(p, null, 'compressor', { listen: pad.id, cut: 0, threshold: -42 })
  const imprint = insert(p, null, 'imprint', { listen: pad.id, mix: 0 })
  return { p, pad, body, edge, level, comp, imprint }
}

test('Compare detector inputs in the mix, then keep just one change', () => {
  const { p, edge, body, comp, level } = pair()
  route(p, level, body.amp, 'pitch', 0.2)
  const s = new Session(p)
  const listen = (target, id) => inputChoice(s, target, id)
  const original = play(p)(4096).samples
  for (const [target, id] of [
    [comp, edge.id],
    [level, edge.id],
    [comp, ''],
    [comp, undefined]
  ]) {
    const pick = listen(target, id)
    const trial = pick.hear()
    assert.equal(trial.monitor, undefined)
    const mix = play(trial.patch)(4096).samples
    if (id !== undefined) assert.notDeepEqual(mix, original)
    assert.deepEqual(s.p, p)
    pick.commit()
    assert.deepEqual(s.p, trial.patch)
    assert.equal(s.byId.get(target.id).listen, id)
    s.undo()
    assert.deepEqual(s.p, p)
  }
})

test('pad, layer and whole mix can all be heard while two processors and a follower share a pad', () => {
  const { p, pad, body, edge, level, comp, imprint } = pair()
  const hear = (node, mode = '') => {
    const render = play(p, node, mode)
    render(0).post({ type: 'on', key: 51, v: 106, id: 'other' })
    return render(4096)
  }
  const dry = hear(pad)
  const mix = hear(p.main)
  assert.notDeepEqual(mix.samples, dry.samples)
  assert.deepEqual(dry.samples, hear(body).samples)
  assert.deepEqual(dry.right, hear(edge).right)
  assert.ok(dry.info().levels[level.id].output > 0)
  for (const node of [comp, imprint]) {
    const padInput = hear(node, 'detector')
    assert.deepEqual(padInput.samples, dry.samples)
    assert.deepEqual(padInput.right, dry.right)
    node.listen = edge.id
    const hit = hear(node, 'detector')
    assert.ok(hit.samples.every((x) => x === 0))
    assert.deepEqual(hit.right, dry.right)
    node.listen = pad.id
  }
})

test('a follower measures the pad sum before rectifying, without adding it to the output', () => {
  const { p, body, edge, level } = pair()
  p.bus = []
  const dry = play(p)(4096)
  const left = addMod(p, 'follower', 'Body', { listen: body.id })
  const all = addMod(p, 'follower', 'All', { listen: p.main.id })
  const reference = play(p)(4096)
  assert.deepEqual(reference.samples, dry.samples)
  assert.deepEqual(reference.right, dry.right)
  const meters = reference.info().levels
  assert.deepEqual(meters[level.id], meters[all.id])
  assert.ok(meters[left.id].input > 0)
  body.amp.pan = edge.amp.pan = 0
  replace(p, edge.sources[0], 'osc')
  Object.assign(edge.sources[0], { shape: 0, phase: 50, level: body.sources[0].level })
  edge.amp.s = body.amp.s
  const cancelled = play(p)(4096).info().levels
  assert.ok(cancelled[level.id].input < cancelled[left.id].input * 0.001)
})

test('a pad input follows its layers to Voice and back, including a parked effect', () => {
  const { p, pad, body, level, comp } = pair()
  route(p, level, body.amp, 'pitch', 0.2)
  replace(p, comp, 'drive')
  const saved = media.open(media.pack(p)).patch
  const voice = translate.asVoice(saved, pad.id, false).patch
  const inputIds = (patch) => [
    patch.mods[0].listen,
    patch.bus[0].variants.compressor.listen,
    patch.bus[1].listen
  ]
  assert.deepEqual(inputIds(voice), Array(3).fill(voice.main.id))
  const kit = translate.asDrum(voice, 50)
  assert.deepEqual(inputIds(kit), Array(3).fill(kit.pads[0].id))
})
