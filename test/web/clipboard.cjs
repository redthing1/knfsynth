'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library } = require('./setup.cjs')
const { Session } = require('../../src/editor/model/session.js')
const { read } = require('../../src/editor/model/patch.js')
const { editor, clipboard } = require('../../src/editor/workspace/context.js')

// load the real menu commands without mounting the controls.
globalThis.HTMLElement = class {}
globalThis.customElements = { define() {} }
globalThis.IntersectionObserver = class {}
globalThis.document = { addEventListener() {}, querySelector: () => ({}) }
const { partActions, moduleActions, partMenu } = require('../../src/editor/workspace/actions.js')

function open(t, preset) {
  t.mock.method(globalThis, 'setTimeout', () => {})
  const s = new Session(library.get(preset).open().patch)
  editor.current = { s, v: { kept: [] } }
  return s
}

function copy(commands, label) {
  const command = commands.find((item) => item.name === label)
  assert.ok(command, label)
  command.action()
  return clipboard.part
}

test('copy Ghost from the part or a module and paste onto Centre in one edit', (t) => {
  const s = open(t, 'kit')
  const wires = s.p.parts.find((b) => b.name === 'Wires')
  s.select(wires.pad, 'B')
  const ghost = copy(partActions(wires), 'Copy part · Ghost')
  assert.deepEqual(copy(moduleActions(wires.amp), 'Copy Wires part · Ghost'), ghost)
  assert.equal(s.state.past.length, 0)

  s.select(wires.pad, 'A')
  assert.equal(partMenu()[0].name, 'Paste Wires · Centre')
  const added = s.pasteParts(clipboard.part)
  assert.equal(added.amp.d, 157)
  assert.equal(added.amp.wait, 23)
  assert.equal(added.fx[0].cut, 660)
  assert.equal(s.val(added, 'on'), 1)
  assert.equal(read(s.p, added, 'on', wires.pad + 'B'), 0)
  s.undo()
  assert.deepEqual(s.p, s.initial[0])
})

test('a stroke selected on another pad leaves both source strokes intact', (t) => {
  const s = open(t, 'kit')
  const wires = s.p.parts.find((b) => b.name === 'Wires')
  s.select(wires.pad)
  const both = copy(partActions(wires), 'Copy part · both strokes')
  const kick = s.p.pads.find((d) => d.name === 'Kick')
  s.select(kick.id, 'B')
  assert.deepEqual(copy(moduleActions(wires.amp), 'Copy Wires part · both strokes'), both)

  s.select(kick.id)
  const added = s.pasteParts(clipboard.part)
  assert.equal(read(s.p, added.amp, 'd', kick.id + 'A'), 277)
  assert.equal(read(s.p, added.amp, 'd', kick.id + 'B'), 157)
})

test('Voice copies have no stroke choice', (t) => {
  const s = open(t, 'init')
  const tone = s.group[0]
  const data = copy(partActions(tone), 'Copy part')
  assert.deepEqual(data.parts, [tone])
  assert.equal(partMenu()[0].name, 'Paste Tone')
})

test('a shared drum layer offers the two source strokes when pasting onto keys', (t) => {
  const s = open(t, 'emptyKit')
  const b = s.group[0]
  b.on = 0
  s.p.local[s.pad + 'B'] = { [b.id + '.on']: 1 }
  copy(partActions(b), 'Copy part · both strokes')
  assert.equal(partMenu()[0].name, 'Paste ' + b.name)

  s.select(s.pad, 'A')
  const options = () =>
    partMenu()
      .filter((c) => c.name.startsWith('Paste'))
      .map((c) => c.name)
  assert.deepEqual(options(), [
    'Paste ' + b.name + ' · Head (off) → Head',
    'Paste ' + b.name + ' · Rim → Head'
  ])
  editor.current.s = new Session(library.get('init').open().patch)
  assert.deepEqual(options(), ['Paste ' + b.name + ' · Head (off)', 'Paste ' + b.name + ' · Rim'])
})
