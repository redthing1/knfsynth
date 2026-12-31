'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { library, renderNote } = require('./setup.cjs')
const { drawingCandidates } = require('../../src/editor/library/collection.js')
const { borrowDrawing, captureDrawing } = require('../../src/editor/model/drawings.js')
const { copy, lookup, read } = require('../../src/editor/model/patch.js')
const { forStroke } = require('../../src/editor/model/selection.js')
const { Session } = require('../../src/editor/model/session.js')

const sound = (key) => new Session(library.get(key).open().patch)
const take = (s, id) => captureDrawing(s.p, lookup(s.p, id))

test('search for matching drawings without opening instruments or reserving slots', () => {
  const entries = ['porcelain', 'palm', 'cork'].map((key) => ({
    ...library.get(key),
    open: assert.fail
  }))
  const rows = (kind) =>
    drawingCandidates(entries, kind).map((e) => [e.key, ...e.rows[0].map((m) => m.name)])
  assert.deepEqual(rows('body'), [
    ['porcelain', 'Shell'],
    ['palm', 'Head', 'Head']
  ])
  assert.deepEqual(rows('contact'), [
    ['palm', 'Contact', 'Contact'],
    ['cork', 'Knock']
  ])
})

test('borrow a shell on one stroke with the receiving pitch, sustain, touch and routing', () => {
  const s = sound('palm')
  const head = lookup(s.p, 'n9')
  s.select(s.p.parts[0].pad, 'B')
  const original = copy(s.p)
  const shell = take(sound('porcelain'), 'n9')
  const plan = borrowDrawing(s, head, shell)
  const trial = plan.hear()
  assert.equal(trial.scope, 'B')
  assert.equal(trial.parts[0].name, 'Centre')
  assert.deepEqual(s.p, original)

  assert.equal(plan.commit(), head)
  assert.deepEqual(s.p, trial.patch)
  const expected = copy(original)
  for (const key of ['modes', 'mode', 'damp', 'stretch']) {
    if (head[key] !== shell.drawing[key])
      expected.local[s.local][head.id + '.' + key] = shell.drawing[key]
  }
  assert.deepEqual(s.p, expected)
  s.undo()
  assert.deepEqual(s.p, original)
})

test('remap two hands onto a different pad or pick one hand for a voice', () => {
  const s = sound('palm')
  const centre = take(s, 'n8')
  const edge = lookup(s.p, 'n19')
  const original = copy(s.p)
  s.select(s.p.parts[1].pad)
  const transfer = borrowDrawing(s, edge, centre)
  const heard = transfer.hear()
  transfer.commit()
  assert.deepEqual(heard.patch, s.p)
  assert.deepEqual(edge.contacts, centre.drawing.contacts)
  const heel = forStroke(centre, 'B')
  assert.deepEqual(read(s.p, edge, 'contacts', s.pad + 'B'), heel.drawing.contacts)
  edge.contacts[0].at += 0.1
  assert.deepEqual(centre.drawing.contacts, lookup(s.p, 'n8').contacts)
  s.undo()
  assert.deepEqual(s.p, original)

  const voice = sound('cork')
  const knock = lookup(voice.p, 'n3')
  const old = copy(voice.p)
  assert.throws(() => borrowDrawing(voice, knock, centre), /stroke/)
  borrowDrawing(voice, knock, heel).commit()
  lookup(old, knock.id).contacts = heel.drawing.contacts
  assert.deepEqual(voice.p, old)
})

test('a shared drawing replaces both strokes and leaves local performance settings alone', () => {
  const s = sound('palm')
  const head = lookup(s.p, 'n9')
  const local = s.pad + 'B'
  const before = copy(s.p.local[local])
  const shell = take(sound('porcelain'), 'n9')
  borrowDrawing(s, head, shell).commit()
  assert.equal(read(s.p, head, 'damp', local), shell.drawing.damp)
  delete before[head.id + '.damp']
  assert.deepEqual(s.p.local[local], before)
})

test('borrow just the ring times, leaving pitches and levels independent', () => {
  const s = sound('palm')
  const head = lookup(s.p, 'n9')
  const shell = take(sound('porcelain'), 'n9')
  const before = copy(head)
  const ring = borrowDrawing(s, head, shell, 'Ring')
  const { patch } = ring.hear()
  ring.commit()
  assert.deepEqual(s.p, patch)
  assert.deepEqual(head, {
    ...before,
    damp: shell.drawing.damp,
    modes: { ...before.modes, lengths: shell.drawing.modes.lengths }
  })
  assert.ok(borrowDrawing(s, head, shell, 'Ring').current)
  const levels = copy(head.modes.levels)
  borrowDrawing(s, head, shell, 'Tune').commit()
  assert.equal(head.mode, shell.drawing.mode)
  assert.deepEqual(head.modes.levels, levels)
  assert.deepEqual(head.modes.cents, shell.drawing.modes.cents)
  borrowDrawing(s, head, shell, 'Level').commit()
  assert.deepEqual(head.modes, shell.drawing.modes)
})

test('fit the same hand to two different lengths and play the edit as heard', () => {
  const s = sound('palm')
  const hand = lookup(s.p, 'n8')
  const original = copy(s.p)
  const pattern = take(sound('cork'), 'n3')
  const fit = borrowDrawing(s, hand, pattern, 'Fit time')
  const { patch } = fit.hear()
  const hit = (p, alt) => renderNote(p, { keys: [48], pad: s.pad, alt, frames: 4096 })
  const end = (rows) => Math.max(...rows.map((p) => p.at + p.rise + p.decay))
  fit.commit()
  for (const side of ['A', 'B']) {
    const contacts = (p) => read(p, lookup(p, hand.id), 'contacts', s.pad + side)
    const newer = contacts(s.p)
    assert.equal(newer.length, pattern.drawing.contacts.length)
    assert.ok(Math.abs(end(newer) - end(contacts(original))) < 1e-6)
    const edited = hit(s.p, side === 'B')
    assert.notDeepEqual(edited, hit(original, side === 'B'))
    assert.deepEqual(edited, hit(patch, side === 'B'))
  }
  s.undo()
  assert.deepEqual(s.p, original)
})
