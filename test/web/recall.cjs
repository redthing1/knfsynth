'use strict'
const test = require('node:test')
const a = require('node:assert/strict')
const M = require('./setup.cjs')
const { capture, apply } = M.recall
const { comparison, open } = M.media
function state(s) {
  return {
    focus: s.group[0].sources[0].id,
    slots: [],
    kept: [],
    detail: new Set(),
    collapsed: new Set(),
    frames: {},
    strips: new Map(),
    aux: 'Motion',
    follow: {},
    scroll: {},
    first: 48,
    note: 55,
    zoom: 250,
    hold: 120
  }
}
function read(data) {
  const { patch, other, second, view } = open(M.copy(data))
  const s = new M.Session(patch, () => {}, other)
  if (second) s.compare(1)
  const v = state(s)
  return { s, v, layout: apply(s, v, view) }
}
const play = (p, d) =>
  M.renderNote(p, { keys: [d.key], pad: d.id, alt: true, frames: 18560, velocity: 115 })
test('Save a comparison with both drum kits, alternate strokes, parked takes, one file per recording', () => {
  const s = new M.Session(M.library.get('hold').open().patch),
    v = state(s)
  s.compare(1)
  const kick = s.p.pads[1]
  s.select(kick.id, 'B')
  const b = s.group[1],
    m = b.sources[0]
  s.reshape(m, (x) => (x.id = 'deepTap'))
  M.replace(s.p, b.sources[0], 'osc')
  const snare = s.p.parts[2].sources[0]
  s.p.local[s.p.pads[0].id + 'B'][snare.id + '.asset'] = { id: 'deep' }
  v.focus = m.id
  v.aux = 'Pattern'
  v.kept = [m.id]
  v.detail.add(m.id)
  const bytes = comparison(s, capture(s, v, 'Ranges'))
  a.equal(bytes.recordings.length, 9)
  a.equal(new Set(bytes.recordings.map((r) => r.id)).size, 9)
  const next = read(bytes)
  a.equal(next.s.active, 1)
  a.equal(next.s.local, kick.id + 'B')
  a.equal(next.layout, 'Ranges')
  a.deepEqual(next.v.kept, v.kept)
  a.ok(next.v.detail.has(m.id))
  for (let i = 0; i < 2; i++) {
    const before = s.bank[i].p,
      after = next.s.bank[i].p
    a.deepEqual(after, before)
    a.deepEqual(play(after, after.pads[0]), play(before, before.pads[0]))
    a.deepEqual(play(after, after.pads[1]), play(before, before.pads[1]))
    a.equal(next.s.bank[i].past.length, 0)
  }
  const restored = next.s.byId.get(m.id)
  M.replace(next.s.p, restored, 'take')
  a.equal(M.read(next.s.p, restored, 'asset', next.s.local).id, 'deepTap')
  a.equal(s.p.parts[4].sources[0].kind, 'osc')
})

test('A comparison restores intent and the prior selection without window coordinates or a running gesture', () => {
  const s = new M.Session(M.library.get('crowded').open().patch),
    v = state(s),
    paths = s.p.views[0].fields
  const old = s.group.at(-1).amp.id
  v.kept = [old]
  v.slots = [v.focus, old]
  v.aux = 'Strip'
  v.strips.set('0--', { paths, chosen: [paths[1]], record: { start: 20 }, scroll: 501 })
  v.together = { title: 'Distance', paths, previous: { focus: old, width: 2436, height: 1357 } }
  const snap = capture(s, v, 'Rack')
  const data = comparison(s, snap)
  a.ok(!JSON.stringify(data.view).match(/"width"|"height"|"scroll"|"record"|"chosen"/))
  const { s: opened, v: w, layout } = read(data)
  a.equal(layout, 'Rack')
  a.deepEqual(w.strips.get('0--'), { paths, chosen: [], scroll: 0 })
  a.equal(w.together.previous.focus, old)
  a.equal(w.together.previous.part, opened.group.at(-1).id)
  a.deepEqual(w.together.paths, paths)
  a.deepEqual(w.slots, v.slots)
  a.equal(w.aux, 'Strip')
  a.equal(opened.monitor, undefined)
  a.equal(opened.solo, '')
  a.equal(opened.pending, null)
  a.deepEqual(opened.p, s.p)
})

test('Keep oscillator detail selection and both independently edited sides of a saved comparison', () => {
  const { patch, other } = M.library.get('taps').open()
  for (const side of [patch, other]) M.bank.resize(side.parts[1].sources[0].partials, 96)
  const s = new M.Session(patch, () => {}, other)
  const v = state(s)
  s.compare(1)
  const d = s.p.pads[1]
  s.select(d.id, 'B')
  const m = s.group[0].sources[0]
  v.bankId = v.focus = m.id
  v.frames[m.id + '.partial'] = { mode: 'Tune', i: 73, left: 289 }
  v.frames[m.id + '.field1' + s.local] = 4
  s.reshape(m, (x) => (x.offsets[73] = 65))
  const { s: q, v: w } = read(comparison(s, capture(s, v, 'Desk')))
  a.equal(q.local, d.id + 'B')
  a.equal(w.bankId, m.id)
  a.deepEqual(w.frames[q.frameKey(q.byId.get(m.id), 'partial')], { mode: 'Tune', i: 73, left: 0 })
  a.equal(w.frames[m.id + '.field1' + q.local], 4)
  a.equal(q.val(q.byId.get(m.id), 'partials').offsets[73], 65)
  q.compare(0)
  a.equal(q.val(q.byId.get(m.id), 'partials').offsets[73], 0)
})

test('Every patch opens the same device panels, independent of its factory origin', () => {
  for (const key of M.library.keys()) {
    const s = new M.Session(M.library.get(key).open().patch)
    const v = state(s)
    const panels = M.recall.panels(s)
    const imported = read(M.media.pack(s.p))
    a.deepEqual(panels, M.recall.panels(imported.s))
    a.deepEqual(
      panels.filter((tab) => tab !== 'Repeat'),
      ['Motion', 'Routes', 'Strip', 'Pattern', s.kit ? 'Kit' : 'Keys']
    )
    a.deepEqual(open(M.copy(M.media.pack(s.p))), { patch: s.p })
    const q = read(comparison(s, { ...capture(s, v, 'Desk'), aux: 'Missing' }))
    a.notEqual(q.v.aux, 'Missing')
  }
})

test('A bad second patch fails atomically. Stale presentation preferences can be skipped safely', () => {
  const s = new M.Session(M.library.get('hold').open().patch),
    v = state(s)
  const data = M.copy(comparison(s, capture(s, v, 'Desk')))
  const n = M.media.rows.size
  data.sides[1].parts[0].amp.a = -4
  data.recordings[0].name = 'Another recording'
  a.throws(() => read(data), /Invalid/)
  a.equal(n, M.media.rows.size)
  a.throws(() => read({ ...data, sides: [s.p, M.library.get('init').open().patch] }), /Mixed/)
  a.throws(() => read({ ...data, active: 2 }), /Invalid/)
  const t = read(
    comparison(s, {
      focus: 'n9999999',
      aux: 'Unknown',
      frames: { n1: 'yes' },
      layout: 'Lost',
      kept: [null, 1],
      strips: [null],
      hold: -1
    })
  )
  a.equal(t.v.focus, v.focus)
  a.equal(t.v.aux, 'Motion')
  a.deepEqual(t.v.kept, [])
  a.deepEqual(t.s.p, s.p)
})

test('Opening or saving a comparison keeps edits isolated from its source and the next open', () => {
  const s = new M.Session(M.library.get('hold').open().patch)
  const first = s.p.name
  const v = state(s)
  const file = comparison(s, capture(s, v, 'Desk'))
  s.p.name = 'Changed since saving'
  v.kept.push('n1')
  const play = open(file)
  a.equal(play.patch.name, first)
  a.deepEqual(play.view.kept, [])
  play.other.name = 'On second side'
  play.view.kept.push('n2')
  a.equal(open(file).other.name, first)
  a.deepEqual(open(file).view.kept, [])
})

test('Repeat follows the drawing, including a second selected rule and a removed one', () => {
  const s = new M.Session(M.library.get('init').open().patch)
  const v = state(s)
  a.equal(M.recall.panels(s).includes('Repeat'), false)
  s.edit('Add two rules', (p) => {
    M.addMod(p, 'repeat')
    v.rule = M.addMod(p, 'repeat').id
  })
  v.aux = 'Repeat'
  const view = capture(s, v, 'Desk')
  const restored = read(comparison(s, view))
  a.equal(restored.v.aux, 'Repeat')
  a.equal(restored.v.rule, v.rule)
  a.equal(M.recall.panels(restored.s).filter((tab) => tab === 'Repeat').length, 1)

  s.undo()
  const cleared = read(comparison(s, view))
  a.notEqual(cleared.v.aux, 'Repeat')
  a.equal(cleared.v.rule, undefined)
  a.equal(M.recall.panels(cleared.s).includes('Repeat'), false)
})

test('A reopened partial curve keeps its harmonic, frame and view', () => {
  const s = new M.Session(M.library.get('glaze').open().patch)
  const v = state(s)
  const m = s.p.parts[1].sources[0]
  v.bankId = v.focus = m.id
  v.frames[s.frameKey(m, 'partial')] = { mode: 'Curves', i: 1, left: 0 }
  s.compare(1)
  v.frames[s.frameKey(m, 'partial')] = { mode: 'Tune', i: 0, left: 0 }
  s.compare(0)
  a.equal(v.frames[s.frameKey(m, 'partial')].i, 1)
  v.frames[m.id + '.field0'] = 4
  const reopened = read(comparison(s, capture(s, v, 'Desk')))
  a.equal(reopened.v.bankId, m.id)
  a.deepEqual(reopened.v.frames, v.frames)
})

function workspace() {
  const links = []
  const programs = []
  const U = (M.UI = {
    links,
    programs,
    host: { navigation: { replace: (...args) => links.push(args) } },
    audio: { program: (p) => programs.push(p.name) },
    endAudition() {},
    $$: () => [],
    peek() {},
    listen() {},
    reveal() {},
    clearKeys() {},
    draw() {},
    layout: 'Desk',
    notify(type, change) {
      if (type === 'structure' && change.replace) U.documents.reframe(change.replace)
    }
  })
  const path = require.resolve('../../src/editor/workspace/documents.js')
  delete require.cache[path]
  require(path)
  return U
}

test('opening a comparison link starts on the requested side and keeps edits in this session', () => {
  const U = workspace()
  U.documents.go('ripple', 'desk', 1)
  a.deepEqual(U.programs, ['Ripple · Stutter'])
  a.deepEqual(U.links.at(-1), ['ripple', 'Desk', 1])

  U.s.edit('Rename', (p) => (p.name = 'My Stutter'))
  U.documents.go('ripple', 'desk')
  a.equal(U.s.p.name, 'Ripple · Halo')
  U.navigate()
  a.deepEqual(U.links.at(-1), ['ripple', 'Desk', undefined])

  U.load('relay')
  U.documents.go('ripple', 'desk', 1)
  a.equal(U.s.p.name, 'My Stutter')
  a.deepEqual(U.programs, ['Ripple · Stutter', 'Relay', 'My Stutter'])
})

test('undo a sound choice back to the Repeat editor, then redo back to the new pins', () => {
  const U = workspace()
  U.load('relay')
  const s = U.s
  const rule = s.p.mods.find((m) => m.kind === 'repeat').id
  const focus = s.group[1].sources[0].id
  Object.assign(U.v, { aux: 'Repeat', rule, focus, kept: [focus] })
  s.useSound(M.patternFit(s.p, M.library.get('undertow').open().patch).build().patch)
  a.equal(U.v.rule, undefined)
  a.deepEqual(U.v.kept, [])
  const pin = s.group[0].amp.id
  U.v.kept = [pin]
  U.v.aux = 'Pattern'

  s.undo()
  a.equal(U.v.aux, 'Repeat')
  a.equal(U.v.rule, rule)
  a.equal(U.v.focus, focus)
  a.deepEqual(U.v.kept, [focus])
  s.undo(true)
  a.deepEqual(U.v.kept, [pin])
  a.equal(U.v.aux, 'Pattern')
  a.ok(U.documents.sources().some((x) => x.title === 'Relay' && !x.current))
})
