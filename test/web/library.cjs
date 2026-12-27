'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { defaultPresets, library } = require('./setup.cjs')
const { media } = require('../../src/editor/model/material.js')

test('The offline library is the packaged form of the editable documents', () => {
  execFileSync(process.execPath, [path.resolve(__dirname, '../../tools/library.cjs'), '--check'])
  for (const [device, key] of Object.entries(defaultPresets)) {
    assert.equal(library.get(key).device, device)
  }
})

test('Every library entry opens independently, including both sides and parked material', () => {
  for (const [key, info] of library) {
    const { patch: first, other } = info.open()
    const name = first.name
    assert.equal(first.device, info.device)
    if (info.pad) assert.ok(first.pads.some((p) => p.id === info.pad))
    first.name = 'Changed'
    assert.equal(library.get(key).open().patch.name, name)

    const sides = [first]
    if (other) sides.push(other)
    for (const side of sides) {
      const file = media.pack(side)
      const copy = media.open(JSON.parse(JSON.stringify(file))).patch
      assert.deepEqual(side, copy)
    }
  }
})
