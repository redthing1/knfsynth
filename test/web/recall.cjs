'use strict'
const test = require('node:test')
const { partialKit } = require('./support/partials.cjs')
const a = require('node:assert/strict')
const { renderNote, library } = require('./setup.cjs')
const { pagesFor, pageForField } = require('../../src/editor/model/pages.js')
const { bank } = require('../../src/editor/model/bank.js')
const { replace, addMod } = require('../../src/editor/model/compose.js')
const { media } = require('../../src/editor/model/material.js')
const { copy, read: patchRead } = require('../../src/editor/model/patch.js')
const { groups } = require('../../src/editor/model/groups.js')
const { patternFit } = require('../../src/editor/model/pattern_fit.js')
const { Session } = require('../../src/editor/model/session.js')
const { Desk } = require('../../src/editor/workspace/desk/positions.js')
const { recall } = require('../../src/editor/workspace/recall.js')
const { capture, apply } = recall
const { comparison, open } = media
function state(s) {
  return {
    focus: s.group[0].sources[0].id,
    desk: new Desk(),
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
  const { patch, other, second, view } = open(copy(data))
  const s = new Session(patch, () => {}, other)
  if (second) s.compare(1)
  const v = state(s)
  return { s, v, layout: apply(s, v, view) }
}
test('the chosen harmonic outlet follows a comparison and stays out of the patch', () => {
  const s = new Session(library.get('rill').open().patch)
  const part = s.group[0]
  const source = part.sources.find((m) => m.bandOutput)
  const v = state(s)
  v.focus = source.id
  v.bandPorts = new Set([source.id, part.amp.id, 'missing'])
  const before = copy(s.p)
  const view = capture(s, v, 'Desk')
  const saved = read(comparison(s, view))
  a.deepEqual(saved.v.bandPorts, new Set([source.id]))
  a.deepEqual(s.p, before)
  a.equal(groups.destination(part, source).name, 'Wood')
  a.equal(groups.destination(part, source, 'band').name, 'Glass')
})

const play = (p, d) =>
  renderNote(p, { keys: [d.key], pad: d.id, alt: true, frames: 18560, velocity: 115 })
test('Save a comparison with both drum kits, alternate strokes, parked takes, one file per recording', () => {
  const s = new Session(library.get('hold').open().patch),
    v = state(s)
  s.compare(1)
  const kick = s.p.pads[1]
  s.select(kick.id, 'B')
  const b = s.group[1],
    m = b.sources[0]
  s.reshape(m, (x) => (x.id = 'deepTap'))
  replace(s.p, b.sources[0], 'osc')
  const snare = s.p.parts[2].sources[0]
  s.p.local[s.p.pads[0].id + 'B'][snare.id + '.asset'] = { id: 'deep' }
  v.focus = m.id
  v.aux = 'Pattern'
  v.desk.kept = [m.id]
  v.desk.current.slots = [m.id, b.amp.id]
  const bytes = comparison(s, capture(s, v, 'Ranges'))
  a.equal(bytes.recordings.length, 9)
  a.equal(new Set(bytes.recordings.map((r) => r.id)).size, 9)
  const next = read(bytes)
  a.equal(next.s.active, 1)
  a.equal(next.s.local, kick.id + 'B')
  a.equal(next.layout, 'Ranges')
  a.deepEqual(next.v.desk.kept, v.desk.kept)
  a.deepEqual(next.v.desk.current.slots, v.desk.current.slots)
  for (let i = 0; i < 2; i++) {
    const before = s.bank[i].p,
      after = next.s.bank[i].p
    a.deepEqual(after, before)
    a.deepEqual(play(after, after.pads[0]), play(before, before.pads[0]))
    a.deepEqual(play(after, after.pads[1]), play(before, before.pads[1]))
    a.equal(next.s.bank[i].past.length, 0)
  }
  const restored = next.s.byId.get(m.id)
  replace(next.s.p, restored, 'take')
  a.equal(patchRead(next.s.p, restored, 'asset', next.s.local).id, 'deepTap')
  a.equal(s.p.parts[4].sources[0].kind, 'osc')
})

test('A comparison restores intent and the prior selection without window coordinates or a running gesture', () => {
  const s = new Session(library.get('crowded').open().patch),
    v = state(s),
    delay = [...s.byId.values()].find((m) => m.kind === 'echo'),
    paths = [...s.p.views[0].fields.slice(1), delay.id + '.tapLevel1']
  const old = s.group.at(-1).amp.id
  v.desk.kept = [old]
  v.desk.current.slots = [v.focus, old]
  v.aux = 'Strip'
  v.strips.set('0--', { paths, chosen: [paths[1]], record: { start: 20 }, scroll: 501 })
  v.together = { title: 'Distance', paths, previous: { focus: old, width: 2436, height: 1357 } }
  s.setMonitor(old, 'input', 2, { id: v.focus, index: 1 })
  const snap = capture(s, v, 'Desk')
  const data = comparison(s, snap)
  a.ok(!JSON.stringify(data.view).match(/"width"|"height"|"scroll"|"record"|"chosen"/))
  const { s: opened, v: w, layout } = read(data)
  a.equal(layout, 'Desk')
  a.deepEqual(w.strips.get('0--'), { paths, chosen: [], scroll: 0 })
  a.equal(w.together.previous.focus, old)
  a.equal(w.together.previous.part, opened.group.at(-1).id)
  a.deepEqual(w.together.paths, paths)
  a.deepEqual(w.desk.current.slots, v.desk.current.slots)
  a.equal(w.aux, 'Strip')
  a.equal(opened.monitor, '')
  a.equal(opened.band, '')
  a.equal(opened.monitorStrike, undefined)
  a.equal(opened.solo, '')
  a.equal(opened.pending, null)
  a.deepEqual(opened.p, s.p)
})

test('Keep oscillator detail selection and both independently edited sides of a saved comparison', () => {
  const patch = partialKit(),
    other = partialKit()
  for (const side of [patch, other]) bank.resize(side.parts[1].sources[0].partials, 96)
  const s = new Session(patch, () => {}, other)
  const v = state(s)
  s.compare(1)
  const d = s.p.pads[1]
  s.select(d.id, 'B')
  const m = s.group[0].sources[0]
  v.drawingId = v.focus = m.id
  v.frames[m.id + '.partial'] = { mode: 'Tune', i: 73, left: 289 }
  v.frames[m.id + '.field1' + s.local] = 4
  s.reshape(m, (x) => (x.offsets[73] = 65))
  const { s: q, v: w } = read(comparison(s, capture(s, v, 'Desk')))
  a.equal(q.local, d.id + 'B')
  a.equal(w.drawingId, m.id)
  a.deepEqual(w.frames[q.frameKey(q.byId.get(m.id), 'partial')], { mode: 'Tune', i: 73, left: 0 })
  a.equal(w.frames[m.id + '.field1' + q.local], 4)
  a.equal(q.val(q.byId.get(m.id), 'partials').offsets[73], 65)
  q.compare(0)
  a.equal(q.val(q.byId.get(m.id), 'partials').offsets[73], 0)
})

test('return to the response settings for a connection on reopening', () => {
  const s = new Session(library.get('luma').open().patch)
  const v = state(s)
  const [wire] = s.p.parts[0].wires
  v.aux = 'Routes'
  v.follow = { to: wire.id, key: 'depth', mode: 'Details' }
  v.route = s.p.links.find((l) => l.to === wire.id).id
  const { v: opened } = read(comparison(s, capture(s, v, 'Desk')))
  a.deepEqual(opened.follow, v.follow)
  a.equal(opened.route, v.route)
})

test('a drum comparison keeps the Pitch lane and the pad editor open beside its routes', () => {
  const s = new Session(library.get('kit').open().patch)
  const v = state(s)
  const pad = s.p.pads[0]
  s.select(pad.id)
  v.aux = 'Routes'
  v.follow = { to: pad.id, key: 'note' }
  v.lockMod = 'pitch'
  v.together = {
    title: pad.name,
    paths: [pad.id + '.note'],
    previous: { focus: v.focus, pad: pad.id }
  }
  v.focus = pad.id
  const { v: opened } = read(comparison(s, capture(s, v, 'Desk')))
  a.equal(opened.lockMod, 'pitch')
  a.equal(opened.focus, pad.id)
  a.deepEqual(opened.follow, v.follow)
  a.deepEqual(opened.together.paths, v.together.paths)
})

test('a saved send reopens its own row in the mixer on the current stroke', () => {
  const s = new Session(library.get('kit').open().patch)
  s.select(s.p.pads.at(-1).id, 'B')
  const b = s.group[0]
  const lane = s.edit('Add hall', (p) => groups.add(p, [], 'Hall'))
  const m = s.edit('Send to hall', (p) => groups.send(p, b, lane))
  s.update(m, 'level', 62)
  const stage = groups.mixer(s.p)
  const v = state(s)
  v.focus = m.id
  v.desk.current.slots = [stage.id]
  v.aux = 'Routes'
  v.follow = { to: m.id, key: 'level' }
  const { s: restored, v: opened } = read(comparison(s, capture(s, v, 'Desk')))
  a.equal(opened.focus, m.id)
  a.deepEqual(opened.desk.current.slots, [stage.id])
  a.deepEqual(opened.follow, v.follow)
  a.equal(opened.part, 'bus')
  a.equal(restored.laneFor(opened.focus).id, lane.id)
  a.equal(restored.panelId(opened.focus), stage.id)
  a.equal(restored.val(restored.byId.get(m.id), 'level'), 62)
  a.equal(restored.local, b.pad + 'B')
  restored.select(b.pad, 'A')
  a.equal(restored.val(restored.byId.get(m.id), 'level'), 25)
})

test('Every patch opens the same device panels, independent of its factory origin', () => {
  for (const key of library.keys()) {
    const s = new Session(library.get(key).open().patch)
    const v = state(s)
    const panels = recall.panels(s)
    const imported = read(media.pack(s.p))
    a.deepEqual(panels, recall.panels(imported.s))
    a.deepEqual(
      panels.filter((tab) => tab !== 'Repeat'),
      ['Motion', 'Routes', 'Strip', 'Pattern', s.kit ? 'Kit' : 'Keys']
    )
    a.deepEqual(open(copy(media.pack(s.p))), { patch: s.p })
    const q = read(comparison(s, { ...capture(s, v, 'Desk'), aux: 'Missing' }))
    a.notEqual(q.v.aux, 'Missing')
  }
})

test('A bad second patch fails atomically. Stale presentation preferences can be skipped safely', () => {
  const s = new Session(library.get('hold').open().patch),
    v = state(s)
  const data = copy(comparison(s, capture(s, v, 'Desk')))
  const n = media.rows.size
  data.sides[1].parts[0].amp.a = -4
  data.recordings[0].name = 'Another recording'
  a.throws(() => read(data), /Invalid/)
  a.equal(n, media.rows.size)
  a.throws(() => read({ ...data, sides: [s.p, library.get('init').open().patch] }), /Mixed/)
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
  a.deepEqual(t.v.desk.kept, [])
  a.deepEqual(t.s.p, s.p)
})

test('Opening or saving a comparison keeps edits isolated from its source and the next open', () => {
  const s = new Session(library.get('hold').open().patch)
  const first = s.p.name
  const v = state(s)
  const file = comparison(s, capture(s, v, 'Desk'))
  s.p.name = 'Changed since saving'
  v.desk.kept.push('n1')
  const play = open(file)
  a.equal(play.patch.name, first)
  a.deepEqual(play.view.kept, [])
  play.other.name = 'On second side'
  play.view.kept.push('n2')
  a.equal(open(file).other.name, first)
  a.deepEqual(open(file).view.kept, [])
})

test('Repeat follows the drawing, including a second selected rule and a removed one', () => {
  const s = new Session(library.get('init').open().patch)
  const v = state(s)
  a.equal(recall.panels(s).includes('Repeat'), false)
  s.edit('Add two rules', (p) => {
    addMod(p, 'repeat')
    v.rule = addMod(p, 'repeat').id
  })
  v.aux = 'Repeat'
  const view = capture(s, v, 'Desk')
  const restored = read(comparison(s, view))
  a.equal(restored.v.aux, 'Repeat')
  a.equal(restored.v.rule, v.rule)
  a.equal(recall.panels(restored.s).filter((tab) => tab === 'Repeat').length, 1)

  s.undo()
  const cleared = read(comparison(s, view))
  a.notEqual(cleared.v.aux, 'Repeat')
  a.equal(cleared.v.rule, undefined)
  a.equal(recall.panels(cleared.s).includes('Repeat'), false)
})

test('an instance can save navigation before its first sound edit', () => {
  const { patch } = library.get('bronze').open()
  const file = { ...media.pack(patch), view: { layout: 'Desk' } }
  const { s, layout } = read(file)
  a.equal(layout, 'Desk')
  a.equal(Object.hasOwn(s.p, 'view'), false)
})

test('A reopened partial curve keeps its harmonic, frame and view', () => {
  const s = new Session(library.get('glaze').open().patch)
  const v = state(s)
  const m = s.p.parts[1].sources[0]
  v.drawingId = v.focus = m.id
  v.frames[s.frameKey(m, 'partial')] = { mode: 'Curves', i: 1, left: 0 }
  s.compare(1)
  v.frames[s.frameKey(m, 'partial')] = { mode: 'Tune', i: 0, left: 0 }
  s.compare(0)
  a.equal(v.frames[s.frameKey(m, 'partial')].i, 1)
  v.frames[m.id + '.field0'] = 4
  const reopened = read(comparison(s, capture(s, v, 'Desk')))
  a.equal(reopened.v.drawingId, m.id)
  a.deepEqual(reopened.v.frames, v.frames)
})

function workspace() {
  const { workspaceState } = require('../../src/editor/workspace/context.js')
  const { createDocuments } = require('../../src/editor/workspace/documents.js')
  const ui = workspaceState()
  ui.links = []
  ui.programs = []
  ui.host = { navigation: { replace: (...args) => ui.links.push(args) } }
  ui.audio = { program: (p) => ui.programs.push(p.name) }
  ui.documents = createDocuments(ui, {
    leave() {},
    reveal() {},
    draw() {},
    change(type, change) {
      if (type === 'structure' && change.replace) ui.documents.reframe(change.replace)
    }
  })
  return ui
}

test('autosave keeps edited sounds together with their recordings and leaves presets alone', async () => {
  const { autosave } = require('../../src/host/web/edits.js')
  const files = new Map()
  const store = {
    read: (id) => files.get(id),
    async write(id, data) {
      files.set(id, structuredClone(data))
    }
  }
  const ui = workspace()
  const edits = autosave(ui, store, a.fail)
  ui.documents.go('hold', 'desk')
  edits.commit()
  await Promise.resolve()
  a.equal(files.size, 0)

  const name = ui.session.p.name
  ui.session.duplicate()
  ui.session.edit('Rename', (p) => (p.name = 'Side B'))
  edits.commit()
  const id = edits.current()
  await Promise.resolve()
  a.ok(files.get(id).recordings.length)
  ui.documents.load('relay')
  a.equal(edits.current(), undefined)
  await edits.restore(id)
  a.ok(ui.session.hasHistory)

  const next = workspace()
  const reopened = autosave(next, store, a.fail)
  await reopened.restore(id)
  a.equal(next.session.active, 1)
  a.equal(next.session.p.name, 'Side B')
  a.equal(next.session.other.name, name)
  a.equal(next.layout, 'Desk')
  next.session.edit('Rename', (p) => (p.name = 'Second pass'))
  reopened.commit()
  await Promise.resolve()
  a.equal(files.size, 1)
  a.equal(files.get(id).sides[1].name, 'Second pass')
  a.equal(library.get('hold').open().patch.name, name)
})

test('Pattern follows the current pad even if that pad has no events', () => {
  const ui = workspace()
  ui.documents.load('latch')
  const s = ui.session
  const snare = s.p.pads[0].id
  const kick = s.p.pads[1].id
  const beat = s.p.seq.events.find((hit) => hit.pad === kick)
  s.select(snare)
  a.equal(s.eventFor(beat.id).pad, snare)
  s.select(kick, 'B')
  a.equal(s.eventFor(beat.id), beat)
  s.arrange('Clear kick', ({ seq }) => {
    seq.events = seq.events.filter((hit) => hit.pad !== kick)
  })
  a.equal(s.eventFor(beat.id), undefined)
  s.undo()
  a.equal(s.eventFor(beat.id).id, beat.id)
})

test('making space for an editor in a short window keeps the saved dock preference', () => {
  const ui = workspace()
  ui.documents.load('lilt')
  ui.dockMode = 'compact'
  a.equal(ui.folded, true)
  a.equal(capture(ui.session, ui.view, 'Desk').fold, false)

  ui.folded = false
  a.equal(ui.folded, false)
  a.equal('raised' in capture(ui.session, ui.view, 'Desk'), false)
  ui.folded = true
  ui.dockMode = 'split'
  a.equal(ui.folded, false)

  ui.folded = true
  ui.dockMode = 'compact'
  ui.dockMode = 'split'
  a.equal(ui.folded, true)
})

test('a phone can stay on Pattern across a sound change without saving a different split', () => {
  const ui = workspace()
  ui.documents.load('lilt')
  ui.folded = true
  ui.dockMode = 'single'
  ui.view.aux = 'Pattern'
  ui.folded = false
  ui.session.useSound(library.get('relay').open().patch)
  a.equal(ui.view.aux, 'Pattern')
  a.equal(ui.folded, false)
  ui.session.undo()
  a.equal(ui.folded, false)
  a.equal(capture(ui.session, ui.view, 'Desk').fold, true)
  ui.dockMode = 'split'
  a.equal(ui.folded, true)
})

test('Parallax opens in Desk with Motion and respects an explicit layout link', () => {
  const ui = workspace()
  ui.documents.go('relay', 'desk')
  a.equal(ui.view.aux, 'Strip')
  ui.documents.load('parallax')
  a.equal(ui.layout, 'Desk')
  a.equal(ui.view.aux, 'Motion')
  a.ok(recall.panels(ui.session).includes('Repeat'))

  const linked = workspace()
  linked.documents.go('parallax', 'time')
  a.equal(linked.layout, 'Time')
  a.equal(linked.view.aux, 'Motion')
})

test('opening a comparison link starts on the requested side and keeps edits in this session', () => {
  const ui = workspace()
  ui.documents.go('ripple', 'desk', 1)
  a.deepEqual(ui.programs, ['Ripple · Stutter'])
  a.deepEqual(ui.links.at(-1), ['ripple', 'Desk', 1])

  ui.session.edit('Rename', (p) => (p.name = 'My Stutter'))
  ui.documents.go('ripple', 'desk')
  a.equal(ui.session.p.name, 'Ripple · Halo')
  ui.documents.navigate()
  a.deepEqual(ui.links.at(-1), ['ripple', 'Desk', undefined])

  ui.documents.load('relay')
  ui.documents.go('ripple', 'desk', 1)
  a.equal(ui.session.p.name, 'My Stutter')
  a.deepEqual(ui.programs, ['Ripple · Stutter', 'Relay', 'My Stutter'])
})

test('undo a sound choice back to the Repeat editor, then redo back to the new pins', () => {
  const ui = workspace()
  ui.documents.load('relay')
  const s = ui.session
  const rule = s.p.mods.find((m) => m.kind === 'repeat').id
  const focus = s.group[1].sources[0].id
  Object.assign(ui.view, { aux: 'Repeat', rule, focus })
  ui.view.desk.pin(focus)
  s.useSound(patternFit(s.p, library.get('undertow').open().patch).build().patch)
  a.equal(ui.view.rule, undefined)
  a.deepEqual(ui.view.desk.kept, [])
  const pin = s.group[0].amp.id
  ui.view.desk.kept = [pin]
  ui.view.aux = 'Pattern'

  s.undo()
  a.equal(ui.view.aux, 'Repeat')
  a.equal(ui.view.rule, rule)
  a.equal(ui.view.focus, focus)
  a.deepEqual(ui.view.desk.kept, [focus])
  s.undo(true)
  a.deepEqual(ui.view.desk.kept, [pin])
  a.equal(ui.view.aux, 'Pattern')
  a.ok(ui.documents.sources().some((x) => x.title === 'Relay' && !x.current))
})

test('opening a clean factory version preserves unnamed edits, both sides and undo', () => {
  const ui = workspace()
  ui.documents.load('relay')
  const s = ui.session
  const level = s.p.main.level
  s.edit('Quieter', (p) => (p.main.level = level - 4))
  s.compare(1)
  s.edit('Narrow', (p) => (p.main.stereo = 20))
  const entries = ui.documents.sources()
  const work = entries.find((e) => e.current)
  const factory = entries.find((e) => e.key === 'relay')
  a.equal(work.bank, 'Session')
  a.equal(work.open().patch.main.level, level - 4)
  a.equal(factory.open().patch.main.level, level)
  a.equal(ui.programs.length, 1)
  ui.documents.activate(factory)
  a.notEqual(ui.session, s)
  a.equal(ui.session.p.main.level, level)
  const saved = ui.documents.sources().find((e) => e.bank === 'Session')
  ui.documents.activate(saved)
  a.equal(ui.session, s)
  a.equal(s.active, 1)
  a.equal(s.p.main.stereo, 20)
  s.undo()
  a.equal(s.p.main.stereo, s.initial[1].main.stereo)
  s.compare(0)
  a.equal(s.p.main.level, level - 4)
  s.undo()
  a.equal(s.p.main.level, level)
})

test('a host preset change keeps the edited project in Session without collecting clean loads', () => {
  const ui = workspace()
  ui.host.device = 'Voice'
  const load = (key) => ui.documents.load('instance', library.get(key).open())
  load('ripple')
  const project = ui.session
  project.edit('Rename', (p) => (p.name = 'Base'))
  project.compare(1)
  project.edit('Rename', (p) => (p.name = 'Alternate'))
  project.undo()

  ui.documents.load('undertow')
  load('sunroom')
  load('relay')
  const entries = ui.documents.sources().filter((e) => e.bank === 'Session')
  a.deepEqual(entries.map((e) => e.category).sort(), ['Draft', 'Project'])
  a.equal(ui.session.p.name, 'Relay')
  ui.documents.activate(entries.find((e) => e.category === 'Draft'))
  a.equal(ui.session, project)
  a.equal(project.active, 1)
  project.undo(true)
  a.equal(project.p.name, 'Alternate')
  a.equal(project.other.name, 'Base')
})

test('the browser can choose a side before sending the sound to the host', () => {
  const ui = workspace()
  ui.documents.load('kit')
  a.ok(ui.documents.sources().every((e) => e.device === 'Drum'))
  ui.documents.select('Voice')
  const file = ui.documents.sources().find((e) => e.key === 'ripple')
  const before = ui.programs.length
  ui.documents.activate(file, 1)
  a.deepEqual(ui.programs.slice(before), ['Ripple · Stutter'])
  a.equal(ui.session.active, 1)
  const current = ui.documents.sources().filter((e) => e.current)
  a.equal(current.length, 1)
  a.ok(current[0].open().second)
})

test('index both instruments in fixed Voice, borrow a take and reopen the untouched pair', async (t) => {
  const { documents } = require('./setup.cjs')
  const { addFiles } = require('../../src/editor/model/library.js')
  const { copyParts } = require('../../src/editor/model/transfer.js')
  const ui = workspace()
  ui.host.device = 'Voice'
  ui.documents.load('init')
  const original = ui.session
  const { patch, other } = library.get('ripple').open()
  const pair = comparison(new Session(patch, () => {}, other, true), { layout: 'Desk' })
  const drum = media.pack(library.get('hold').open().patch)
  drum.recordings[0].name = 'Personal shell'
  const count = media.rows.size
  const reads = t.mock.method(documents, 'open')
  await addFiles([
    { name: 'Pair.knf.json', read: () => pair },
    { name: 'Drum.knf.json', read: () => drum }
  ])

  const personal = (e) => e.bank === 'Personal'
  const kit = ui.documents.sources(null).find((e) => personal(e) && e.device === 'Drum')
  const [voice] = ui.documents.sources().filter(personal)
  a.equal(voice.title, other.name)
  a.throws(() => ui.documents.openFile(drum), /Open in KNF Drum/)
  a.throws(() => ui.documents.activate(kit), /Open in KNF Drum/)
  a.equal(reads.mock.callCount(), 0)
  a.equal(media.rows.size, count)
  a.equal(ui.session, original)
  a.equal(ui.programs.length, 1)

  const source = kit.open().patch
  original.pasteParts(copyParts(source, [source.parts[0]], 'B'))
  const file = media.pack(original.p)
  a.equal(file.recordings[0].name, 'Personal shell')
  a.notEqual(file.recordings[0].id, drum.recordings[0].id)
  a.deepEqual(open(file).patch, original.p)
  original.undo()
  a.deepEqual(original.p, original.initial[0])

  ui.documents.activate(voice)
  a.equal(ui.layout, 'Desk')
  a.deepEqual(ui.session.p, other)
  ui.session.edit('Rename', (p) => (p.name = 'My variation'))
  ui.documents.activate(ui.documents.sources().find(personal), 0)
  a.deepEqual(ui.session.p, patch)
  a.deepEqual(ui.session.other, other)
  a.ok(ui.documents.sources().some((e) => e.title === 'My variation'))
})

test('A comparison reopens unison and a linked envelope editor at the control being studied', () => {
  const s = new Session(library.get('sateen').open().patch)
  const v = state(s)
  const part = s.p.parts[0]
  const src = part.sources[0]
  const env = s.p.mods.find((m) => m.kind === 'env')
  v.frames[src.id + '.unison'] = { mode: 'tune', i: 3 }
  v.frames[part.amp.id + '.unison'] = { mode: 'tune', i: 4 }
  v.pages = new Map([
    [src.id, 'unison'],
    [part.amp.id, 'unison'],
    ['n5000', 'scan']
  ])
  v.focus = env.id
  v.aux = 'Routes'
  v.follow = { to: env.id, key: 'a' }
  v.together = {
    title: 'Swell',
    pages: new Map(),
    paths: [env.id + '.a', part.amp.id + '.a'],
    previous: { focus: src.id }
  }
  const next = read(comparison(s, capture(s, v, 'Desk'))).v
  const frame = src.id + '.unison'
  a.deepEqual(next.frames, { [frame]: { mode: 'voices', i: 3 } })
  for (const mode of ['spread', 'voices', 'waves', 'starts']) {
    const selection = { mode, i: 0, row: 'level', clock: 'main' }
    v.frames[frame] = selection
    const recalled = read(comparison(s, capture(s, v, 'Desk'))).v
    a.deepEqual(recalled.frames[frame], selection)
  }
  v.frames[frame] = { mode: 'starts', i: -1 }
  a.deepEqual(read(comparison(s, capture(s, v, 'Desk'))).v.frames, {})
  a.deepEqual([...next.pages], [[src.id, 'unison']])
  a.deepEqual([...next.together.pages], [])
  a.equal(next.focus, env.id)
  a.equal(next.aux, 'Routes')
  a.deepEqual(next.together.paths, v.together.paths)
  a.equal(next.together.previous.focus, src.id)
  a.deepEqual(next.follow, v.follow)
})

test('following a destination keeps visible controls and opens hidden ones', () => {
  const classic = pagesFor({ kind: 'osc' })
  const pulse = pageForField(classic, 0, 'pulsePhase')
  a.equal(classic.pages[pulse].id, 'pulse')
  a.equal(pageForField(classic, pulse, 'duty'), pulse)
  a.equal(pageForField(classic, pulse, 'pulseMix'), pulse)
  a.equal(pageForField(classic, 0, 'duty'), 0)
  const divide = pageForField(classic, 0, 'subWave')
  a.equal(classic.pages[divide].id, 'divide')
  a.equal(pageForField(classic, 0, 'subTurns'), divide)
  a.equal(pageForField(classic, divide, 'sub'), divide)
  a.equal(pageForField(classic, 0, 'sub'), 0)
  a.equal(pageForField(classic, divide, 'skew'), divide)
  a.equal(pageForField(classic, divide, 'phase'), 0)
  a.equal(pageForField(classic, pulse, 'sub'), pulse)
  a.equal(pageForField(classic, divide, 'pulsePhase'), pulse)

  const table = pagesFor({ kind: 'table' })
  for (const [current, key, expected] of [
    [2, 'row', 2],
    [1, 'seek', 0],
    [0, 'detune', 1],
    [1, 'time', 2],
    [2, 'level', 2],
    [0, 'groupTime', 3],
    [1, 'groupSpreadX', 3],
    [3, 'pan', 3],
    [3, 'time', 2]
  ]) {
    a.equal(pageForField(table, current, key), expected)
  }
  const body = pagesFor({ kind: 'body' })
  for (const [current, key, expected] of [
    [0, 'air', 4],
    [3, 'airWidth', 4],
    [4, 'decay', 4],
    [0, 'felt', 3],
    [3, 'mode', 3],
    [3, 'mix', 3],
    [3, 'tune', 0],
    [3, 'press', 2],
    [0, 'spot', 2],
    [0, 'breadth', 2],
    [2, 'damp', 2],
    [2, 'decay', 2],
    [0, 'position', 0],
    [2, 'position', 1],
    [1, 'tune', 1],
    [3, 'mallet', 1],
    [0, 'strikeMap', 1]
  ]) {
    a.equal(pageForField(body, current, key), expected)
  }
  a.equal(pageForField(body, 0, 'position', true), 1)
  a.equal(pageForField(body, 3, 'mix', true), 3)
  const amp = pagesFor({ kind: 'amp' })
  a.equal(pageForField(amp, 0, 'stackDetune'), 1)
  a.equal(pageForField(amp, 1, 'pan'), 1)
  a.equal(pageForField(amp, 1, 'attackBend'), 0)
  const transistor = pagesFor({ kind: 'transistor' })
  a.equal(transistor.pages[1].id, 'circuit')
  for (const key of ['push', 'cells', 'trim', 'cut', 'bias', 'fm']) {
    a.equal(pageForField(transistor, 1, key), 1)
  }
  a.equal(pageForField(transistor, 1, 'poles'), 0)
  a.equal(pagesFor({ kind: 'filter' }), undefined)
})

test('an oscillator page follows its engine and older comparisons still open on Unison', () => {
  const s = new Session(library.get('estuary').open().patch)
  const v = state(s)
  const id = s.p.parts[0].sources[0].id
  v.pages = new Map([[id, 'scan']])
  for (const mode of ['spectrum', 'peak', 'warp']) {
    v.frames[id + '.scope'] = mode
    const view = capture(s, v, 'Desk')
    a.equal(read(comparison(s, view)).v.frames[id + '.scope'], mode)
  }
  for (const [saved, mode] of [
    [true, 'spectrum'],
    ['edit', 'peak']
  ]) {
    const view = capture(s, v, 'Desk')
    view.frames = { [id + '.peaks']: saved }
    a.equal(read(comparison(s, view)).v.frames[id + '.scope'], mode)
  }
  const view = capture(s, v, 'Desk')
  const page = () => read(comparison(s, view)).v.pages.get(id)
  a.equal(page(), 'scan')
  delete view.pages
  view.stacks = [id]
  a.equal(page(), 'unison')
  view.pages = ['scan', null, [id, 'other']]
  a.equal(page(), undefined)
})

test('Wavetable keeps its open editor, selected frame and alternate stroke drawing in a comparison', () => {
  const s = new Session(library.get('hold').open().patch)
  const v = state(s)
  s.compare(1)
  const pad = s.p.pads[1]
  s.select(pad.id, 'B')
  const m = s.group[0].sources[0]
  s.swapModule(m, 'table')
  const table = s.byId.get(m.id)
  v.drawingId = v.focus = table.id
  v.frames[s.frameKey(table, 'cycle')] = 2
  s.reshape(table, (grid) => {
    const frame = grid.rows[0].frames[2]
    frame.samples = frame.samples.slice()
    frame.samples[8] = -0.939
  })

  const { s: reopened, v: view } = read(comparison(s, capture(s, v, 'Desk')))
  const restored = reopened.byId.get(table.id)
  a.equal(reopened.local, pad.id + 'B')
  a.equal(view.drawingId, restored.id)
  a.equal(view.frames[reopened.frameKey(restored, 'cycle')], 2)
  a.equal(reopened.val(restored, 'cycles').rows[0].frames[2].samples[8], -0.939)
  a.notEqual(restored.cycles.rows[0].frames[2].samples[8], -0.939)
  reopened.select(pad.id, 'A')
  a.equal(view.frames[reopened.frameKey(restored, 'cycle')], undefined)
  a.deepEqual(reopened.val(restored, 'cycles'), restored.cycles)
})

test('Open the same tap in a saved comparison without auditioning or extending the selection', () => {
  const s = new Session(library.get('tumbler').open().patch)
  s.compare(1)
  const stick = s.p.parts.flatMap((b) => b.sources).find((m) => m.kind === 'contact')
  s.select(s.owners.get(stick.id).pad, 'B')
  const v = state(s)
  v.focus = v.drawingId = stick.id
  const key = s.frameKey(stick, 'contact')
  v.frames[key] = { i: 1, indices: [0, 1], anchor: 0, zoom: 4 }
  const { s: reopened, v: view } = read(comparison(s, capture(s, v, 'Desk')))
  a.equal(view.drawingId, stick.id)
  a.deepEqual(view.frames[key], { i: 1 })
  a.ok(!reopened.monitor)
})

test('a comparison keeps the selected ring and axis without storing a solo', () => {
  const s = new Session(library.get('bronze').open().patch)
  const v = state(s)
  const body = s.group[0].fx.find((m) => m.kind === 'body')
  v.focus = body.id
  v.frames[body.id + '.mode'] = { mode: 'Ring', i: 6 }
  s.monitor = body.id
  s.band = 'mode'
  s.reshape(body, (data) => (data.lengths[6] = 0.7))

  const { s: reopened, v: view } = read(comparison(s, capture(s, v, 'Desk')))
  a.equal(reopened.byId.get(body.id).modes.lengths[6], 0.7)
  a.deepEqual(view.frames[body.id + '.mode'], { mode: 'Ring', i: 6 })
  a.ok(!reopened.monitor)
})

test('a strike comparison reopens on the same surface without a latched listen', () => {
  const s = new Session(library.get('undergrowth').open().patch)
  const v = state(s)
  const body = s.group[0].fx.find((m) => m.kind === 'body')
  v.focus = body.id
  v.pages = new Map([[body.id, 'strike']])
  const key = body.id + '.mode'
  v.frames[key] = { mode: 'Level', i: 3, partner: true }
  s.monitor = body.id
  s.band = 'modeB'
  const { s: reopened, v: view } = read(comparison(s, capture(s, v, 'Desk')))
  a.equal(view.pages.get(body.id), 'strike')
  a.deepEqual(view.frames[key], v.frames[key])
  a.ok(!reopened.monitor)
})

test('A pinned reference can have focus on the desk of another part', () => {
  const s = new Session(library.get('bass').open().patch)
  const [root, wire] = s.group
  const v = state(s)
  v.desk.enter(s, wire.id)
  v.part = root.id
  v.desk.pin(v.focus)
  v.desk.current.slots = [v.focus, wire.sources[0].id]
  const { s: session, v: next } = read(comparison(s, capture(s, v, 'Desk')))
  next.desk.enter(session, next.part, session.panelId(next.focus))
  a.equal(next.desk.owner, wire.id)
  a.deepEqual(next.desk.current.slots, v.desk.current.slots)
  a.equal(next.focus, v.focus)
})

test('Folding a split belongs to the workspace and survives a comparison save', () => {
  const s = new Session(library.get('ferro').open().patch)
  const v = state(s)
  const part = s.p.parts[0]
  const split = part.fx[0].lanes[0].fx[0]
  v.pages = new Map([
    [split.id, 'pan'],
    [part.fx[0].id, 'stereo']
  ])
  const folded = [part.fx[0].id, part.fx[0].id + '/direct', split.id, split.lanes[1].id]
  v.collapsed = new Set([...folded, part.sources[0].id, part.id, 'bus'])
  const restored = read(comparison(s, capture(s, v, 'Desk')))
  a.deepEqual([...restored.v.collapsed], folded)
  // old mixer pages have no effect when the columns live together.
  a.equal(restored.v.pages.size, 0)
  a.deepEqual(s.p, restored.s.p)
})

test('the table editor restores a selected frame beyond the short gesture limit', () => {
  const s = new Session(library.get('estuary').open().patch)
  const v = state(s)
  const node = s.group[0].sources[0]
  const frame = node.cycles.rows[0].frames[0]
  s.reshape(node, (data) => {
    data.rows = [
      {
        at: 0,
        frames: Array.from({ length: 256 }, (_, i) => ({ at: i / 255, samples: frame.samples }))
      }
    ]
  })
  v.drawingId = v.focus = node.id
  const key = s.frameKey(node, 'cycle')
  v.frames[key] = 204
  const saved = comparison(s, capture(s, v, 'Desk'))
  const { v: next } = read(saved)
  a.equal(next.drawingId, node.id)
  a.equal(next.frames[key], 204)
})

test('a shared kit view can span pads and return to the original sound', () => {
  const s = new Session(library.get('kit').open().patch)
  const [first, second] = s.p.pads
  const one = s.group[0].amp
  const two = s.p.parts.find((b) => b.pad === second.id).amp
  const timing = s.param(two, 'd')

  s.select(second.id)
  a.equal(s.param(two, 'd'), timing)
  a.equal(s.padFor(one), first)
  a.equal(s.applies(one), true)
  const v = state(s)
  v.focus = two.id
  v.aux = 'Routes'
  v.follow = { from: 'velocity', mode: 'Curves' }
  v.together = {
    title: 'Touch',
    from: v.follow.from,
    paths: [one.id + '.d', two.id + '.d'],
    previous: { focus: one.id, pad: first.id }
  }

  const { s: q, v: w } = read(comparison(s, capture(s, v, 'Desk')))
  a.equal(q.pad, second.id)
  a.equal(w.focus, two.id)
  a.deepEqual(w.follow, v.follow)
  a.equal(w.together.from, w.follow.from)
  a.equal(w.together.previous.pad, first.id)
  a.equal(w.together.previous.focus, one.id)
  a.deepEqual(w.together.paths, v.together.paths)

  s.select(second.id, 'B')
  a.equal(s.applies(one), false)
  a.notEqual(s.param(two, 'd'), timing)
  const before = two.d
  const changed = before === 42 ? 55 : 42
  s.param(two, 'd').set(changed)
  a.equal(two.d, before)
  a.equal(s.p.local[second.id + 'B'][two.id + '.d'], changed)
  s.select(second.id)
  a.equal(s.param(two, 'd').value, before)
})
