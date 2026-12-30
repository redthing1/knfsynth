'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library, documents } = require('./setup.cjs')
const { media } = require('../../src/editor/model/material.js')
const { addFiles } = require('../../src/editor/model/library.js')
const { collection, matching } = require('../../src/editor/library/collection.js')
const { fileAccess } = require('../../src/host/files.js')
const { limits } = require('../../src/knf/patch/catalog.js')

test('read one file at a time and keep same-name revisions distinct', async (t) => {
  const host = fileAccess()
  const original = library.get('relay').open().patch
  const revision = structuredClone(original)
  revision.main.level = -13
  const first = media.pack(original)
  const next = media.pack(revision)
  let busy = false
  function file(name, source) {
    return {
      name,
      size: source.length,
      async text() {
        assert.equal(busy, false)
        busy = true
        await Promise.resolve()
        busy = false
        return source
      }
    }
  }

  const saved = file('Twin.knf.json', JSON.stringify(first))
  const oversized = { name: 'Large', size: limits.fileBytes + 1, text: assert.fail }
  let selection = [
    saved,
    file('Bad', '{'),
    file(saved.name, JSON.stringify(next)),
    file('Alias', JSON.stringify(first, null, 2)),
    oversized
  ]
  const attached = new Set()
  const input = {
    remove() {
      attached.delete(this)
    },
    click() {
      assert.ok(attached.has(this))
      assert.equal(this.hidden, true)
      this.files = selection
      if (selection) this.onchange()
      else this.oncancel()
    }
  }
  globalThis.document = { createElement: () => input, body: { append: (el) => attached.add(el) } }
  t.after(() => delete globalThis.document)
  const files = await host.patches()
  assert.equal(attached.size, 0)
  assert.equal(input.multiple, true)
  const { entries, added, errors } = await addFiles(files)
  assert.equal(added, 2)
  assert.equal(errors.length, 2)
  assert.match(errors[1], /exceeds/)
  assert.equal(entries[0], entries[2])
  assert.notEqual(entries[0].key, entries[1].key)

  const rows = matching(collection(new Map(), null, 'Voice'), {
    bank: 'Personal',
    query: 'Twin Carrier'
  })
  assert.deepEqual(
    rows.map((e) => e.detail),
    ['Personal', 'Personal 2']
  )
  const [lead, variant] = rows.map((row, i) => ({
    ...row,
    key: 'personal-' + (29 + i),
    filename: 'Lead ' + (i + 1) + '.knf.json'
  }))
  assert.deepEqual(matching([lead, variant], { query: 'Lead 2' }), [variant])
  rows[0].open().patch.name = 'Changed'
  assert.deepEqual(rows[0].open().patch, original)
  assert.deepEqual(rows[1].open().patch, revision)
  assert.equal((await addFiles(files)).added, 0)
  selection = [saved]
  assert.deepEqual(await host.open(), first)
  assert.equal(input.multiple, false)
  selection = null
  assert.deepEqual(await host.patches(), [])
  assert.equal(await host.open(), null)
  assert.ok(host.isPatch(saved) && host.isPatch({ name: 'Twin.KNF' }))
  assert.equal(host.isPatch({ name: 'Twin.wav' }), false)
  assert.deepEqual(await host.open(saved), first)
  assert.deepEqual(await host.open(JSON.stringify(first)), first)
  await assert.rejects(host.open('null'), /Invalid KNF patch/)
  await assert.rejects(host.open(oversized), /exceeds/)
  assert.equal(attached.size, 0)
})

test('bad audio, bad side B and a cancelled import leave the bank untouched', async (t) => {
  const count = library.size
  const samples = media.rows.size
  const reads = t.mock.method(documents, 'open')
  const file = media.pack(library.get('hold').open().patch)
  const { recordings, ...patch } = file
  const bad = structuredClone(patch)
  bad.parts[0].amp.a = -1
  const pair = { format: 'KNF A/B', version: 1, active: 0, sides: [patch, bad], recordings }
  const corrupt = structuredClone(file)
  corrupt.recordings[0].pcm = '!' + recordings[0].pcm.slice(1)
  const controller = new AbortController()
  const cancel = () => {
    controller.abort()
    return file
  }
  const result = await addFiles(
    [
      { name: 'Bad take', read: () => corrupt },
      { name: 'Bad side', read: () => pair },
      { name: 'Cancelled', read: cancel },
      { name: 'Not read', read: assert.fail }
    ],
    controller.signal
  )
  assert.equal(result.errors.length, 2)
  assert.match(result.errors[0], /Invalid recording/)
  assert.equal(result.added, 0)
  assert.equal(reads.mock.callCount(), 0)
  assert.equal(media.rows.size, samples)
  assert.equal(library.size, count)
})
