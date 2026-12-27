'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const M = require('./setup.cjs')

test('The offline library is the packaged form of the editable documents', () => {
  execFileSync(process.execPath, [path.resolve(__dirname, '../../tools/library.cjs'), '--check'])
  for (const [device, key] of Object.entries(M.defaultPresets)) {
    assert.equal(M.library.get(key).device, device)
  }
})

test('Every library entry opens independently, including both sides and parked material', () => {
  for (const [key, info] of M.library) {
    const { patch: first, other } = info.open()
    const name = first.name
    assert.equal(first.device, info.device)
    if (info.pad) assert.ok(first.pads.some((p) => p.id === info.pad))
    first.name = 'Changed'
    assert.equal(M.library.get(key).open().patch.name, name)

    const sides = [first]
    if (other) sides.push(other)
    for (const side of sides) {
      const file = M.media.pack(side)
      const copy = M.media.open(JSON.parse(JSON.stringify(file))).patch
      assert.deepEqual(side, copy)
    }
  }
})
