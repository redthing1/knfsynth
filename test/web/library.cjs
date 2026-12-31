'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { readFileSync } = require('node:fs')
const { pack } = require('../../tools/library.js')
const { defaultPresets, library } = require('./setup.cjs')
const { describe, initialSound, installLibrary } = require('../../src/editor/model/library.js')
const { media } = require('../../src/editor/model/material.js')
const {
  collection,
  folders,
  matching,
  effectCandidates,
  sourceCandidates,
  suggestedModule,
  suggestedSide,
  suggestedHit
} = require('../../src/editor/library/collection.js')
const { Session } = require('../../src/editor/model/session.js')

test('The offline library is the packaged form of the editable documents', () => {
  const script = readFileSync(path.join(process.env.KNF_GENERATED, 'library.js'), 'utf8')
  const data = JSON.parse(script.slice('KNF.start('.length, script.lastIndexOf(')')))
  assert.deepEqual(data, pack())
  for (const [device, key] of Object.entries(defaultPresets)) {
    assert.equal(library.get(key).device, device)
  }
})

test('factory search needs no player document and both sides match after opening', (t) => {
  // start cold even if a previous suite opened the full bank.
  installLibrary({ ...pack(), recordings: [] })
  const reads = t.mock.method(media, 'open')
  const entries = collection(new Map(), null, 'Voice')
  assert.ok(matching(entries, { query: 'carrier' }).length)
  assert.equal(reads.mock.callCount(), 0)
  for (const entry of library.values()) {
    const expected = describe(entry.open())
    assert.deepEqual(entry.ingredients, expected.ingredients, entry.key)
    assert.deepEqual(entry.keywords, expected.keywords, entry.key)
  }
  const count = reads.mock.callCount()
  assert.ok(count > 0)
  for (const entry of library.values()) entry.open()
  assert.equal(reads.mock.callCount(), count)
})

test('initialising the current instrument leaves the other side and the original recoverable', () => {
  for (const [device, key] of Object.entries(defaultPresets)) {
    const entries = [...library.values()].filter((e) => e.init && e.device === device)
    assert.deepEqual(entries, [initialSound(device)])
    const original = library.get(key).open().patch
    const s = new Session(original)
    s.compare(1)
    s.useSound(initialSound(device).open().patch)
    assert.equal(s.p.name, entries[0].title)
    assert.deepEqual(s.other, original)
    s.undo()
    assert.deepEqual(s.p, original)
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

test('search includes both sides, sources, playing rules and stroke names', () => {
  const voice = collection(new Map(), null, 'Voice')
  const drum = collection(new Map(), null, 'Drum')
  const [pair] = matching(voice, { query: '  Stutter  CHORDS   ' })
  assert.equal(pair.key, 'ripple')
  assert.ok(matching(voice, { query: 'Linear FM' }).some((e) => e.key === 'knuckle'))
  assert.ok(matching(voice, { query: 'Filter FM' }).some((e) => e.key === 'spar'))
  assert.ok(matching(voice, { query: 'Hard sync' }).some((e) => e.key === 'kestrel'))
  assert.equal(suggestedSide(library.get('keel'), 'PM'), 1)
  assert.equal(suggestedSide(pair, 'stutter'), 1)
  assert.equal(suggestedSide(pair, 'glass'), 0)
  assert.equal(suggestedSide(pair, 'ripple period'), undefined)
  assert.deepEqual(
    matching(voice, { query: 'Carrier Repeat Contact' }).map((e) => e.key),
    ['relay']
  )
  assert.equal(matching(drum, { query: 'Snare Ghost Tight' })[0].key, 'kit')
  assert.deepEqual(matching(voice, { query: 'Snare Ghost Tight' }), [])
})

test('a sound name comes before a matching ingredient and a tie keeps the saved side', () => {
  const sound = { title: 'Loom', keywords: ['loom', 'reverse'] }
  const other = { title: 'Felt', keywords: ['loom'] }
  const partial = { title: 'Bloom', keywords: [] }
  assert.deepEqual(matching([partial, other, sound], { query: ' LOOM ' }), [sound, other, partial])
  assert.equal(suggestedSide({ keywords: ['bottom', 'lift ott'] }, 'OTT'), 1)
  assert.deepEqual(matching([{ title: 'Kit', keywords: ['hit bottom'] }], { query: 'ott' }), [])
  assert.equal(suggestedSide(sound, 'loom reverse'), undefined)
  assert.equal(suggestedSide(sound, 'reverse loom'), undefined)
})

test('a renamed effect can be found and borrowed by mode or familiar name', () => {
  const { insert } = require('../../src/editor/model/compose.js')
  const { patch } = library.get('init').open()
  const other = structuredClone(patch)
  insert(other, null, 'chorus', { name: 'Wide', type: 2 })
  insert(other, null, 'lift', { name: 'Bright' })
  const sound = { title: 'Cloud', ...describe({ patch, other }) }
  const effects = effectCandidates([sound], patch, null)
  for (const [query, name] of [
    ['OTT', 'Bright'],
    ['multiband', 'Bright'],
    ['Ensemble', 'Wide']
  ]) {
    assert.equal(matching([sound], { query })[0], sound)
    const [entry] = matching(effects, { query })
    assert.equal(suggestedSide(entry, query), 1)
    const rows = entry.rows[1]
    assert.equal(rows[suggestedModule(rows, query)].name, name)
  }
})

test('borrow a processor by its name, engine, path or receiving group without opening files', () => {
  const { patch } = library.get('init').open()
  const entries = collection(new Map(), null, null)
  for (const e of entries) e.open = () => assert.fail('opened a patch to filter its effects')
  const part = effectCandidates(entries, patch, patch.parts[0])
  const bus = effectCandidates(entries, patch, null)
  const queryChorus = { query: 'Sateen Chorus' }
  assert.deepEqual(matching(part, queryChorus), [])
  const [chorus] = matching(bus, queryChorus)
  assert.equal(chorus.key, 'sateen')
  assert.equal(suggestedSide(chorus, 'Chorus'), 0)
  const loft = matching(bus, { query: 'Loft Room' }).find((e) => e.key === 'latch')
  assert.ok(loft)
  assert.equal(suggestedSide(loft, ''), undefined)
  assert.equal(suggestedSide(loft, 'Loft Room'), 1)

  const query = 'Kiln Rim Drive'
  const [entry] = matching(part, { query })
  const rows = entry.rows[0]
  const selected = rows[suggestedModule(rows, query)]
  assert.equal(selected.name, 'Fire')
  assert.equal(selected.depth, 1)
  assert.equal(entry.rows[1].find((fx) => fx.id === selected.id).depth, 0)
  assert.equal(suggestedModule(rows, 'kiln', 3), 3)
  assert.equal(suggestedSide({ keywords: ['', 'Room'] }, ''), 1)
})

test('the browser groups inputs with their carrier and filters on the whole branch', () => {
  const patch = library.get('opaline').open().patch
  const part = patch.parts[0]
  part.sources.reverse()
  const slot = { key: 'file-1', s: new Session(patch) }
  const entries = collection(new Map([[slot.key, slot]]), slot.s, null)
  const target = library.get('init').open().patch.parts[0]
  const driver = target.sources[0]
  const mix = sourceCandidates(entries, target)
  const { audioLinks, limits } = require('../../src/knf/patch/catalog.js')
  const inputs = (id) =>
    sourceCandidates(
      entries,
      target,
      driver,
      audioLinks.findIndex((m) => m.id === id)
    )
  const fm = inputs('frequency')

  assert.equal(matching(mix, { query: 'Cross stick Sample' })[0].key, 'hold')
  assert.equal(matching(fm, { query: 'Cross stick Sample' })[0].key, 'hold')
  assert.deepEqual(matching(inputs('sync'), { query: 'Cross stick Sample' }), [])
  const [ghost] = matching(mix, { query: 'Latch Ghost' })
  assert.equal(ghost.rows[0][suggestedModule(ghost.rows[0], 'latch ghost')].name, 'Stick noise')
  const rows = fm.find((e) => e.current).rows[0]
  assert.deepEqual(
    rows.map((row) => [row.name, row.depth]),
    [
      ['Stem', 0],
      ['Edge', 1],
      ['Lip', 1],
      ['Overtones', 0]
    ]
  )

  const crowded = { sources: Array(limits.chain - 1).fill(driver) }
  const fit = sourceCandidates(entries, crowded, driver).find((e) => e.current)
  assert.deepEqual(
    fit.rows[0].map((row) => row.name),
    ['Edge', 'Lip', 'Overtones']
  )
})

test('the browser tree scopes both instruments and keeps open edits outside factory families', () => {
  const patch = library.get('inlay').open().patch
  const current = new Session(patch)
  current.update(current.p.parts[0].amp, 'a', 82)
  const slots = new Map([['inlay', { key: 'inlay', s: current }]])
  const entries = collection(slots, current, null)
  const preferences = { starred: (key) => key === 'inlay' }
  const rows = folders(entries, preferences)
  for (const row of rows) {
    const matches = matching(entries, row.filter, preferences)
    assert.equal(matches.length, row.count, row.title)
    if (row.nested)
      assert.ok(matches.every((e) => e.device === row.filter.device && e.category === row.title))
  }
  const session = rows.find((group) => group.title === 'Session')
  assert.equal(matching(entries, session.filter)[0].slot, 'inlay')
  const starred = rows.find((group) => group.filter.starred)
  assert.deepEqual(
    matching(entries, starred.filter, preferences).map((e) => e.key),
    ['inlay']
  )
})

test('style and meter narrow results within a broad family', () => {
  const entries = collection(new Map(), null, 'Drum')
  const find = (category, query, key) =>
    matching(entries, { category, query }).some((item) => item.key === key)
  assert.ok(find('Electronic', 'psychedelic 7/8 3+2+2', 'mirage'))
  assert.ok(find('Breakbeats', 'liquid dnb', 'nightFerry'))
  assert.ok(!find('Breakbeats', 'liquid dnb', 'mirage'))
})

test('narrowing a large bank by favourite, category and name never opens patches', () => {
  const entries = Array.from({ length: 900 }, (_, i) => ({
    ...library.get('init'),
    key: 'test' + i,
    favorite: 'test' + i,
    title: 'Key ' + (i % 300),
    bank: 'Bank ' + Math.floor(i / 300),
    category: 'Pluck',
    open: () => assert.fail('reading a document while filtering')
  }))
  const filters = { query: 'key 293', bank: 'Bank 1', category: 'Pluck', starred: true }
  const get = (key) => matching(entries, filters, { starred: (k) => k === key })
  assert.deepEqual(
    get('test593').map((e) => e.key),
    ['test593']
  )
  assert.deepEqual(get('test293'), [])
})

test('repeated file titles remain distinct from each other and from a favourite', () => {
  const sessions = new Map()
  for (const key of ['file-1', 'file-2']) {
    const s = new Session(library.get('relay').open().patch)
    sessions.set(key, { key, s })
  }
  const current = sessions.get('file-2').s
  const results = collection(sessions, current, 'Voice').filter((e) => e.title === 'Relay')
  assert.deepEqual(
    results.map((e) => e.detail),
    ['Factory', 'File', 'File 2']
  )
  assert.equal(results.find((e) => e.current).slot, 'file-2')
  assert.deepEqual(
    matching(results, { starred: true }, { starred: () => true }).map((e) => e.key),
    ['relay']
  )
})

test('the parts collection finds both instruments without replacing the current one', () => {
  const current = new Session(library.get('init').open().patch)
  const kit = new Session(library.get('emptyKit').open().patch)
  const slots = new Map([
    ['instance', { key: 'instance', s: current }],
    ['file-1', { key: 'file-1', s: kit }]
  ])
  const both = collection(slots, current, null)
  assert.equal(both.find((e) => e.current).device, 'Voice')
  assert.deepEqual(
    matching(both, { query: 'Drum Init File' }).map((e) => e.slot),
    ['file-1']
  )
  assert.equal(matching(both, { query: 'Drum Back room' })[0].key, 'kit')
  assert.ok(collection(slots, current, 'Voice').every((e) => e.device === 'Voice'))
})

test('a precise search follows a drum pad and stroke without guessing between ties', () => {
  const { pads } = library.get('hold').open().patch
  const [snare, kick, tip] = pads
  assert.deepEqual(suggestedHit(pads, 'Cross stick Tip DAMP', snare), { pad: tip, stroke: 'B' })
  assert.deepEqual(suggestedHit(pads, 'Cross stick open', kick), { pad: kick, stroke: 'A' })
  assert.deepEqual(suggestedHit(pads, 'cross stick op', kick), { pad: kick, stroke: null })
  const kit = library.get('kit').open().patch.pads
  assert.deepEqual(suggestedHit(kit, 'Back room half', kit[0]), { pad: kit[3], stroke: 'B' })
  assert.deepEqual(suggestedHit(kit, 'tight hat', kit[0]), { pad: kit[2], stroke: null })
})
