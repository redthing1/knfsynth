'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library } = require('./setup.cjs')
const { limits } = require('../../src/knf/patch/catalog.js')
const { editor } = require('../../src/editor/workspace/context.js')
const { Session } = require('../../src/editor/model/session.js')
const { addMod, addPart, route } = require('../../src/editor/model/compose.js')
const { insertChoice } = require('../../src/editor/model/choices.js')
const { copy } = require('../../src/editor/model/patch.js')
const { copyPad, copyParts, copySource } = require('../../src/editor/model/transfer.js')
const { padVelocity } = require('../../src/editor/model/velocity.js')
const { media } = require('../../src/editor/model/material.js')
const { details } = require('../../src/editor/library/ingredients.js')
const {
  audibleItem,
  audition,
  listening,
  ownAudition,
  endTappedAudition
} = require('../../src/editor/workspace/audition.js')
const { playback } = require('../../src/host/playback.js')
const { createPad } = require('../../src/editor/workspace/build.js')
const { buttonDocument } = require('./support/buttons.cjs')

globalThis.document = buttonDocument()
globalThis.window = new EventTarget()
globalThis.requestAnimationFrame = () => 0

const patch = (key) => library.get(key).open().patch
const press = (trial, shiftKey = false) =>
  trial.button.onpointerdown({ button: 0, isPrimary: true, shiftKey })

function hear(s, data, shiftKey = false) {
  const events = []
  editor.current = { s, v: { note: 72, rangeVel: 100 } }
  editor.audio = {
    audition: (p) => events.push(p),
    hit: (note) => events.push(note),
    off: (id, cut) => events.push([id, cut])
  }
  const trial = audition(() => data && s.audition(data), assert.fail)
  press(trial, shiftKey)
  trial.stop()
  const [candidate, note, ...end] = events
  assert.equal(note.whenIdle, true)
  assert.deepEqual(candidate, s.audition(data).patch)
  assert.deepEqual(end, [['audition', true], null])
  assert.deepEqual(s.p, s.initial[0])
  assert.equal(s.state.past.length, 0)
  return note
}

test('the library lists recordings belonging to the borrowed selection and its strokes', () => {
  const p = patch('hold')
  const [layer] = p.parts
  const [take] = layer.sources
  p.local[layer.pad + 'B'][take.id + '.asset'] = { id: 'deepTap' }
  const names = (data) => {
    const rows = details(data)
    const i = rows.findIndex((row) => row.title === 'Samples')
    return i < 0 ? '' : rows[i + 1].title
  }
  const samples = ['shell', 'deepTap'].map((id) => media.rows.get(id).name).join(' · ')
  assert.equal(names(copyParts(p, [layer])), samples)
  assert.equal(names(copySource(p, layer, take)), samples)
  const voice = patch('init')
  assert.equal(names(copyParts(voice, voice.parts)), '')
})

test('a borrowed pad can be a modulation destination in its own summary', () => {
  const p = patch('kit')
  const pad = p.pads[0]
  route(p, addMod(p, 'macro', 'Lift'), pad, 'note', 5)
  const summary = details(copyPad(p, pad))
  assert.ok(summary.some((row) => row.title === pad.name + ' / Pitch'))
})

test('Hear reaches both sides of the Tip split, including a stroke override', () => {
  const s = new Session(patch('emptyKit'))
  const hold = patch('hold')
  const tip = hold.pads.find((p) => p.name === 'Tip')
  const parts = hold.parts.filter((b) => b.pad === tip.id)
  const [light, full] = parts
  const data = copyPad(hold, tip)
  const main = hear(s, data)
  const alternate = hear(s, data, true)
  assert.equal(main.v, padVelocity(tip, false))
  assert.equal(alternate.v, padVelocity(tip, true))
  assert.ok(main.v >= full.velLow && alternate.v <= light.velHigh)
  assert.equal(hear(s, copyParts(hold, parts)).v, padVelocity(s.padData, false))
  assert.equal(hear(s, copyParts(hold, [full, light]), true).v, padVelocity(s.padData, true))

  const stroke = (hold.local[tip.id + 'B'] ||= {})
  stroke[light.id + '.on'] = 0
  stroke[full.id + '.velLow'] = 92
  assert.equal(hear(s, copyPad(hold, tip), true).v, 92)
  delete stroke[light.id + '.on']
  stroke[light.sources[0].id + '.on'] = 0
  assert.equal(hear(s, copyPad(hold, tip), true).v, 92)
})

test('Hear keeps the played pitch inside a later split and clamps a single part', () => {
  const s = new Session(patch('init'))
  const voice = patch('updraft')
  assert.equal(hear(s, copyParts(voice, voice.parts)).key, 72)
  assert.equal(hear(s, copyParts(voice, [voice.parts[0]])).key, 45)
  voice.parts[1].velHigh = 64
  const { key, v } = hear(s, copyParts(voice, voice.parts))
  assert.deepEqual([key, v], [72, 64])
})

test('a rejected pad leaves the listening position, focus and undo stack alone', () => {
  const p = patch('kit')
  while (p.parts.length < limits.parts) addPart(p, 'osc', '', p.pads[0].id)
  const s = new Session(p)
  s.select(p.pads[1].id, 'B')
  s.solo = s.pad
  s.monitor = s.group[0].sources[0].id
  const v = { focus: s.monitor, kept: [s.monitor], slots: [s.pad], follow: { from: 'velocity' } }
  const before = copy(v)
  editor.current = { s, v }
  editor.audio = { listen: () => assert.fail('monitor reset') }
  const data = copyPad(p, p.pads[0])
  const release = ownAudition(assert.fail)
  try {
    let error
    const trial = audition(
      () => s.audition(data),
      (e) => (error = e)
    )
    press(trial)
    assert.match(error.message, /parts/i)
    assert.throws(() => createPad(null, data), /parts/i)
  } finally {
    release()
  }
  assert.deepEqual(s.p, p)
  assert.equal(s.state.past.length, 0)
  assert.equal(s.solo, p.pads[1].id)
  assert.equal(s.pad, s.solo)
  assert.equal(s.scope, 'B')
  assert.equal(s.monitor, before.focus)
  assert.deepEqual(v, before)
})

test('Starting to play ends a tapped preview while keeping a held comparison', () => {
  const s = new Session(patch('luma'))
  const actions = []
  editor.current = { s, v: { note: 48, rangeVel: 100 } }
  editor.audio = {
    audition: (p) => actions.push(p ? 'preview' : 'live'),
    hit: (note) => actions.push(note.key),
    off: () => actions.push('off')
  }
  const tap = audition(() => ({ patch: s.p, parts: s.p.parts, key: 60 }), assert.fail)
  tap.play()
  endTappedAudition()
  assert.deepEqual(actions.splice(0), ['preview', 60, 'off', 'live'])
  press(tap)
  endTappedAudition()
  assert.deepEqual(actions, ['preview', 60])
  tap.stop()
})

test('A touch that unlocks audio gets one preview. Later holds and slides out stop on lift', () => {
  const s = new Session(patch('luma'))
  const events = []
  editor.current = { s, v: { note: 48, rangeVel: 100 } }
  editor.audio = {
    running: false,
    audition: () => {},
    hit: () => events.push('on'),
    off: () => events.push('off')
  }
  const trial = audition(() => ({ patch: s.p, parts: s.p.parts }), assert.fail)
  const { button } = trial
  button.contains = (target) => target === button
  const pointer = { button: 0, isPrimary: true, pointerType: 'touch' }
  function hold(over) {
    document.elementFromPoint = () => over
    button.onpointerdown({ ...pointer, type: 'pointerdown', timeStamp: 0 })
    button.onpointerup({ ...pointer, type: 'pointerup', timeStamp: 520 })
    button.onlostpointercapture()
    delete document.elementFromPoint
    return events.splice(0)
  }
  assert.deepEqual(hold(null), ['on', 'off'])
  assert.deepEqual(hold(button), ['on'])
  endTappedAudition()
  assert.deepEqual(events.splice(0), ['off'])
  editor.audio.running = true
  assert.deepEqual(hold(button), ['on', 'off'])
})

test('a held audition changes candidates directly and lets go when the key leaves the list', () => {
  const s = new Session(patch('lilt'))
  const events = []
  const taps = []
  editor.current = { s, v: { note: 57, rangeVel: 96 } }
  editor.audio = {
    audition: (p) => events.push(p?.name || 'original'),
    hit: (note) => taps.push(note.key),
    off: (id) => taps.push(id)
  }
  let candidate = patch('flume')
  const hear = audition(() => ({ patch: candidate, parts: candidate.parts }), assert.fail)
  const space = (repeat = false) =>
    hear.hold({ key: ' ', type: 'keydown', timeStamp: -1000, repeat, preventDefault() {} })
  space()
  space(true)
  candidate = patch('opaline')
  hear.refresh()
  window.dispatchEvent(Object.assign(new Event('keyup'), { key: 'ArrowDown' }))
  assert.deepEqual(events, ['Flume', 'Opaline'])
  window.dispatchEvent(Object.assign(new Event('keyup'), { key: ' ' }))
  assert.deepEqual(events, ['Flume', 'Opaline', 'original'])
  assert.deepEqual(taps, [57, 'audition', 57, 'audition'])
  assert.equal(s.state.past.length, 0)

  space()
  window.dispatchEvent(new Event('blur'))
  hear.refresh()
  assert.deepEqual(events.slice(3), ['Opaline', 'original'])
})

test('a running insert follows the gap and a momentary comparison returns to it', (t) => {
  const s = new Session(patch('kiln'))
  const mallet = s.p.parts[0]
  const [base, rim] = mallet.fx[0].lanes
  const sounds = []
  editor.current = { s, v: {} }
  editor.audio = { audition: (p) => sounds.push(p) }
  editor.playing = true
  t.after(() => {
    window.dispatchEvent(new Event('blur'))
    editor.playing = false
  })

  const loop = listening()
  const choice = (owner) => insertChoice(s, owner, 'sweep')
  function effect(owner) {
    const trial = audition(choice(owner).hear, assert.fail)
    trial.loop = loop
    return trial
  }
  function pressFor(trial, ms) {
    trial.button.onpointerdown({ isPrimary: true, button: 0, timeStamp: 0 })
    trial.button.onpointerup({ isPrimary: true, button: 0, timeStamp: ms })
    trial.button.onlostpointercapture()
  }

  const join = effect(mallet)
  pressFor(effect(rim), 60)
  join.play()
  pressFor(effect(base), 400)
  assert.equal(loop.current, join)
  pressFor(join, 60)
  assert.equal(loop.current, undefined)
  const expected = [rim, mallet, base, mallet].map((owner) => choice(owner).hear().patch)
  assert.deepEqual(sounds, [...expected, null])

  join.hold({ key: ' ', type: 'keydown', timeStamp: -1000, preventDefault() {} })
  effect(rim).play()
  window.dispatchEvent(Object.assign(new Event('keyup'), { key: ' ' }))
  assert.equal(loop.current, undefined)
  assert.deepEqual(sounds.slice(5), [expected[1], expected[0], null])
  assert.equal(s.state.past.length, 0)
  assert.deepEqual(s.p, s.initial[0])
})

test('keeping an insert goes straight from the audition to one undoable edit', (t) => {
  const packets = []
  const audio = playback({ started: true }, { update() {}, error: assert.fail })
  audio.attach((m) => packets.push(m))

  const s = new Session(patch('kiln'), (type, change) => {
    if (type === 'structure') audio.program(s.p, s.solo, change)
  })
  editor.current = { s, v: {} }
  editor.audio = audio
  editor.playing = true
  t.after(() => {
    window.dispatchEvent(new Event('blur'))
    editor.playing = false
  })

  const part = s.p.parts[0]
  audio.program(s.p)
  audio.listen(part.id)
  const item = audibleItem('Sweep', () => insertChoice(s, part, 'sweep'))
  press(item.trial)
  assert.equal(packets.at(-2).audition, true)
  packets.length = 0
  item.action()
  assert.deepEqual(
    packets.map((m) => m.type),
    ['program', 'listen']
  )
  assert.equal(packets[0].patch, s.p)
  assert.ok(!('audition' in packets[0]))
  assert.equal(packets[1].id, part.id)
  assert.equal(part.fx.at(-1).kind, 'sweep')
  assert.equal(s.state.past.length, 1)
})

test('a preview follows a changing drawing without another attack or release', () => {
  const s = new Session(patch('luma'))
  let level = 0
  const messages = []
  editor.current = { s, v: { note: 60, rangeVel: 92 } }
  editor.audio = {
    audition: (p) => messages.push(p?.main.level ?? 'original'),
    hit: (note) => messages.push(note.key),
    off: (id) => messages.push(id)
  }
  const preview = audition(() => {
    const p = copy(s.p)
    p.main.level = level
    return { patch: p, parts: p.parts }
  }, assert.fail)
  const loop = listening()
  preview.loop = loop
  press(preview)
  assert.equal(loop.current, undefined)
  assert.equal(loop.playing, preview)
  level = -6
  loop.playing.refresh({ sustain: true })
  preview.stop()
  assert.equal(loop.playing, undefined)
  preview.refresh({ sustain: true })
  assert.deepEqual(messages, [0, 60, -6, 'audition', 'original'])
})
