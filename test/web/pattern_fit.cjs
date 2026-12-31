'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { library } = require('./setup.cjs')
const { addMod } = require('../../src/editor/model/compose.js')
const { MidiTake } = require('../../src/editor/model/midi_take.js')
const { copy: clone } = require('../../src/editor/model/patch.js')
const { patternFit } = require('../../src/editor/model/pattern_fit.js')
const { Session } = require('../../src/editor/model/session.js')
const patch = (key) => library.get(key).open().patch

function notes({ seq }, assignments) {
  return seq.events.map(({ id, ...note }) => {
    if (!assignments?.length) return note
    // A held value belongs to the assigned control, even when its ID changes.
    const holds = {}
    for (const { source, to } of assignments)
      if (to && source.id in note.holds) holds[to.id] = note.holds[source.id]
    return { ...note, holds }
  })
}

test('keep the played phrase and take the new sound’s own playing rules', () => {
  const original = patch('linden')
  const candidate = patch('relay')
  const saved = clone(candidate)
  const { patch: result, missing } = patternFit(original, candidate).build()
  assert.deepEqual(missing, [])
  assert.equal(result.seq.bpm, original.seq.bpm)
  assert.deepEqual(notes(result), notes(original))
  assert.deepEqual(result.mods, candidate.mods)
  assert.deepEqual(result.parts, candidate.parts)
  result.parts[0].name = 'Local'
  assert.deepEqual(candidate, saved)
})

test('snare follows the name before the MIDI key and retains alternate hits', () => {
  const from = patch('hold')
  const to = patch('kit')
  from.seq.events[0].pitch = -3
  const { patch: result, missing } = patternFit(from, to).build()
  const snare = to.pads.find((d) => d.name === 'Snare')
  assert.equal(missing.length, 0)
  assert.equal(snare.key, 38)
  for (const [i, event] of from.seq.events.entries()) {
    const hit = result.seq.events[i]
    if (event.pad === from.pads[0].id) {
      assert.equal(hit.key, snare.key)
      assert.equal(hit.pad, snare.id)
    }
    assert.equal(hit.alt, event.alt)
    assert.equal(hit.pitch, event.pitch)
    assert.equal(hit.v, event.v)
    assert.equal(hit.offset, event.offset)
  }
  assert.equal(result.seq.events.length, from.seq.events.length)
})

test('a smaller kit exposes unmatched pads and rejects conflicting hits on one step', () => {
  const original = patch('kit')
  const before = clone(original.seq.events)
  const fit = patternFit(original, patch('hold'))
  const preview = fit.build()
  assert.deepEqual(preview.missing.map((r) => r.source.name), [
    'Open hat', 'Rim', 'Shaker', 'Clap', 'Tom'
  ])
  const skipped = preview.missing.reduce((n, r) => n + r.count, 0)
  assert.equal(preview.patch.seq.events.length, before.length - skipped)
  for (const r of preview.missing) r.to = null
  assert.deepEqual(fit.build().missing, [])
  for (const r of fit.rows) r.to = r.targets[0]
  assert.throws(() => fit.build(), /two hits at step/)
  assert.deepEqual(original.seq.events, before)
})

test('strike holds require a corresponding LFO, even when numeric IDs coincide', () => {
  const a = patch('init')
  const before = addMod(a, 'lfo', 'Shape', { clock: 2 })
  a.seq.events[0].holds[before.id] = -0.72
  const b = patch('init')
  const unrelated = addMod(b, 'lfo', 'Vibrato', { clock: 2 })
  assert.equal(unrelated.id, before.id)
  addMod(b, 'lfo', 'Shape', { clock: 0 })
  const target = addMod(b, 'lfo', 'Cut', { clock: 2 })
  const fit = patternFit(a, b)
  assert.deepEqual(fit.rows[0].targets, [unrelated, target])
  const trial = fit.build()
  assert.equal(trial.missing.length, 1)
  assert.deepEqual(trial.patch.seq.events[0].holds, {})
  fit.rows[0].to = target
  assert.deepEqual(fit.build().patch.seq.events[0].holds, { [target.id]: -0.72 })
  fit.rows[0].to = null
  assert.equal(fit.build().skipped, 1)
})

test('held macros travel by name and can only map to macros', () => {
  const a = patch('init')
  const leap = addMod(a, 'macro', 'Leap')
  a.seq.events[0].holds[leap.id] = 0
  const b = patch('init')
  addMod(b, 'lfo', 'Leap', { clock: 2 })
  const second = addMod(b, 'macro', 'Distance')
  const fit = patternFit(a, b)
  assert.deepEqual(fit.rows[0].targets, [second])
  assert.equal(fit.build().missing.length, 1)
  fit.rows[0].to = second
  assert.deepEqual(fit.build().patch.seq.events[0].holds, { [second.id]: 0 })
  second.name = 'LEAP'
  assert.deepEqual(patternFit(a, b).build().patch.seq.events[0].holds, { [second.id]: 0 })
})

test('using a sound replaces one side and restores its selection, take and history on undo', () => {
  const s = new Session(patch('relay'))
  const original = clone(s.p)
  s.compare(1)
  s.edit('Fine tune', (p) => (p.main.tune = 1))
  const part = s.group[1]
  s.solo = part.id
  s.rememberEditor(part.amp.id)
  const rule = s.p.mods.find((m) => m.kind === 'repeat')
  const take = new MidiTake(2)
  take.clip = [{ key: 68 }]
  s.state.takes.set(rule.id, take)
  const saved = clone(s.p)
  const { patch: matched } = patternFit(s.p, patch('linden')).build()
  s.useSound(matched)
  assert.equal(s.state.past.length, 2)
  assert.equal(s.solo, '')
  assert.equal(s.state.takes.size, 0)
  assert.deepEqual(s.bank[0].p, original)
  assert.deepEqual(s.p, matched)
  s.undo()
  assert.deepEqual(s.p, saved)
  assert.equal(s.solo, part.id)
  assert.equal(s.editorFor(), part.amp.id)
  assert.equal(s.state.takes.get(rule.id), take)
  s.undo()
  assert.deepEqual(s.p, original)
  s.undo(true)
  s.undo(true)
  assert.deepEqual(s.p, matched)
  assert.deepEqual(s.bank[0].p, original)
})

test('transpose the phrase without changing the note rule, original or source', () => {
  const original = patch('linden')
  const relay = patch('relay')
  const fit = patternFit(original, relay)
  const down = fit.build(-12).patch
  assert.deepEqual(
    notes(down),
    notes(original).map((e) => ({ ...e, key: e.key - 12 }))
  )
  assert.deepEqual(down.mods, relay.mods)
  assert.deepEqual(notes(fit.build().patch), notes(original))
  assert.throws(() => fit.build(128))
})

test('the same sound keeps dormant holds and distinguishes pads with the same name', () => {
  const kit = patch('kit')
  kit.pads[1].name = kit.pads[0].name
  const source = addMod(kit, 'lfo', 'Sway', { clock: 0 })
  kit.seq.events[0].holds[source.id] = 0.2
  const { patch: copy, missing } = patternFit(kit, kit).build()
  assert.deepEqual(missing, [])
  assert.deepEqual(notes(copy), notes(kit))
})

test('dropping a pad also drops its holds from the decisions still to make', () => {
  const kit = patch('kit')
  const source = addMod(kit, 'lfo', 'Edge', { clock: 2 })
  const target = patch('hold')
  const open = kit.pads.find((m) => m.name === 'Open hat')
  const hit = kit.seq.events.find((e) => e.pad === open.id)
  hit.holds[source.id] = 0.21
  const fit = patternFit(kit, target)
  const pad = fit.rows.find((r) => r.source === open)
  const hold = fit.rows.find((r) => r.source === source)
  pad.to = target.pads[0]
  for (const row of fit.rows) if (row !== pad && row !== hold) row.to = null
  assert.deepEqual(fit.build().missing, [hold])
  pad.to = null
  assert.deepEqual(fit.build().missing, [])
  assert.equal(fit.build().skipped, 0)
})

test('every factory side can preview every phrase on the same instrument', () => {
  const sounds = Array.from(library.values()).flatMap((entry) => {
    const { patch, other } = entry.open()
    return other ? [patch, other] : [patch]
  })
  for (const source of sounds) {
    for (const to of sounds) {
      if (source.device !== to.device) continue
      const fit = patternFit(source, to)
      const { patch: p, missing, skipped } = fit.build()
      assert.equal(p.seq.bpm, source.seq.bpm)
      if (!missing.length) assert.equal(p.seq.events.length, source.seq.events.length)
      if (source === to) assert.deepEqual(p, source)
      if (source.device === 'Voice') {
        assert.deepEqual(notes(p), notes(source, fit.rows))
        assert.equal(skipped, missing.reduce((sum, row) => sum + row.count, 0))
      }
    }
  }
})
