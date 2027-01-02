'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library } = require('./setup.cjs')
const { Session } = require('../../src/editor/model/session.js')
const { paths } = require('../../src/editor/model/patch.js')
const { listenRoute } = require('../../src/editor/model/choices.js')
const {
  editorChoice,
  editorGroups,
  editorSelection,
  groupRoute,
  routeGroups,
  routePath
} = require('../../src/editor/model/route_groups.js')
const { nearbyRoute } = require('../../src/editor/workspace/route_selection.js')
const { separateSource } = require('../../src/editor/panels/connection.js')
const { throughSend } = require('../../src/editor/workspace/listen_path.js')
const { editor } = require('../../src/editor/workspace/context.js')
const { partActions, moduleActions } = require('../../src/editor/workspace/actions.js')
const {
  beginVisit,
  groupTargets,
  follow,
  returnDock,
  visitOrigin,
  setDock
} = require('../../src/editor/workspace/navigation.js')
const { addMod, insert, remove } = require('../../src/editor/model/compose.js')

function inlay() {
  const s = new Session(library.get('inlay').open().patch)
  const bloom = s.p.mods.find((m) => m.name === 'Bloom')
  const cutoff = s.p.links.find((l) => l.from === bloom.id)
  const attack = s.p.links.find((l) => l.to === bloom.id)
  const v = { aux: 'Strip', follow: {}, focus: cutoff.to, linkScroll: 47 }
  editor.current = { s, v }
  editor.redraw = { dock() {}, path() {} }

  const opened = []
  function visit({ to, key, from, id }) {
    const back = returnDock({ target: { to, key }, title: key, show: () => opened.push(key) })
    follow({ from }, id, back)
  }
  return { v, cutoff, attack, visit, opened }
}

test('walk from Cutoff through Bloom Attack to Fingers and back one assignment at a time', () => {
  const { v, cutoff, attack, visit, opened } = inlay()
  visit(cutoff)
  v.linkScroll = 82
  visit(attack)
  follow({ from: attack.via })

  v.routeBack.restore()
  assert.equal(v.follow.from, cutoff.from)
  assert.equal(v.linkScroll, 82)
  assert.equal(v.route, cutoff.id)
  v.routeBack.restore()
  assert.equal(v.aux, 'Strip')
  assert.equal(v.linkScroll, 47)
  assert.deepEqual(opened, ['a', 'cut'])
})

test('a Desk visit restores the row first and then the control that opened the dock', () => {
  const { v, cutoff, opened } = inlay()
  const { to, key, from, id } = cutoff
  const target = { to, key }
  const origin = returnDock({ show: () => opened.push('dial') })
  follow(target, id, origin)
  follow({ from }, id, returnDock({ target, show: () => opened.push('row') }))

  v.routeBack.restore()
  assert.equal(v.routeBack, origin)
  assert.equal(v.route, id)
  assert.deepEqual(opened, ['row'])
  v.routeBack.restore()
  assert.equal(v.aux, 'Strip')
  assert.equal(v.linkScroll, 47)
  assert.deepEqual(opened, ['row', 'dial'])
})

test('return from a source to the selected input, then to the original control', () => {
  const { v, cutoff, opened } = inlay()
  const { to, key, from, id } = cutoff
  const target = { to, key }
  const back = returnDock({ target, show: () => opened.push(key) })
  const settings = { ...target, mode: 'Details' }
  follow(settings, id, back)
  follow({ from }, id, returnDock({ target: settings }))
  v.routeBack.restore()
  assert.deepEqual(v.follow, settings)
  assert.equal(v.route, id)
  v.routeBack.restore()
  assert.equal(v.aux, 'Strip')
  assert.deepEqual(opened, ['cut'])
})

test('revisiting a source through the palette does not build a loop of return buttons', () => {
  const { v, cutoff, attack, visit, opened } = inlay()
  visit(cutoff)
  visit(attack)
  follow({ from: cutoff.from })
  visit(attack)
  v.routeBack.restore()
  assert.equal(v.routeBack, null)
  assert.deepEqual(opened, ['a'])
})

test('expanding a source to all assignments keeps the selected row and the way back', () => {
  const { v, cutoff, attack, visit, opened } = inlay()
  visit(cutoff)
  visit(attack)
  setDock('Routes')
  assert.deepEqual(v.follow, {})
  assert.equal(v.route, attack.id)

  v.routeBack.restore()
  assert.equal(v.route, cutoff.id)
  v.routeBack.restore()
  assert.deepEqual(opened, ['a', 'cut'])
})

function sidechain() {
  const s = new Session(library.get('init').open().patch)
  const b = s.group[0]
  const comp = s.edit('Compress return', (p) => {
    const lane = insert(p, null, 'parallel').lanes[1]
    lane.name = 'Tail'
    return insert(p, lane, 'compressor', { listen: b.id })
  })
  editor.current = { s, v: { desk: { kept: [] } } }
  return { s, b, comp }
}

test('part and Amp menus find nested detectors and ignore parked ones', () => {
  const { s, b, comp } = sidechain()
  const options = () => [partActions(b), moduleActions(b.amp)]
  for (const items of options()) {
    assert.equal(items.find((m) => m.name === 'Edit Compressor').hint, 'Tail')
    assert.ok(items.some((m) => m.name === 'Add Follower'))
  }

  s.edit('Follow', (p) => addMod(p, 'follower', 'Pulse', { listen: b.id }))
  for (const items of options()) assert.ok(items.some((m) => m.name === 'Listeners…'))
  s.swapModule(comp, 'drive')
  for (const items of options()) {
    assert.equal(items.find((m) => m.name === 'Edit Pulse').hint, 'Motion')
    assert.ok(items.some((m) => m.name === 'Add Follower'))
    assert.ok(!items.some((m) => m.name === 'Listeners…'))
  }
})

test('a cross-pad visit returns only while the selected route still reaches that pad', () => {
  const s = new Session(library.get('metro').open().patch)
  const kick = s.padData
  const air = s.p.mods.find((m) => m.name === 'Air')
  const link = s.p.links.find((l) => l.from === air.id)
  editor.current = { s, v: { focus: s.editorFor() } }
  s.select(kick.id, 'A')
  const visit = beginVisit(kick, s.byId.get(link.to))
  visit.destination = link.id
  s.select(s.padFor(link).id)
  assert.equal(visitOrigin(), kick)
  assert.equal(visit.scope, 'A')
  s.edit('Remove destination', (p) => remove(p, link))
  assert.equal(visitOrigin(), undefined)
})

test('a return follows the same detector through undo and expires on removal', () => {
  const { s, b, comp } = sidechain()
  editor.view.visit = { from: comp.id, to: b.id, side: s.active }
  s.edit('Rename', () => (comp.name = 'Room'))
  assert.equal(visitOrigin().name, 'Room')
  s.undo()
  const current = visitOrigin()
  assert.equal(current.name, 'Compressor')
  s.edit('Remove', (p) => remove(p, current))
  assert.equal(visitOrigin(), undefined)
  s.undo()
  assert.equal(visitOrigin(), undefined)
})

test('a send visit keeps the selected branch through edits and expires when the send goes', () => {
  const s = new Session(library.get('kiln').open().patch)
  const b = s.p.parts[0]
  const send = b.sends[0]
  const lane = s.laneFor(send.id)
  const lip = b.fx.find((m) => m.kind === 'parallel').lanes[1].fx[0]
  editor.current = { s, v: { focus: lip.id, desk: { kept: [] } } }
  editor.redraw = { context() {} }

  const visit = beginVisit(b, lane, send)
  assert.equal(visit.focus, lip.id)
  s.edit('Rename', () => (b.name = 'Felt'))
  assert.equal(visitOrigin().name, 'Felt')
  s.undo()
  assert.equal(visitOrigin().id, b.id)
  s.edit('Remove send', (p) => remove(p, s.byId.get(send.id)))
  assert.equal(visitOrigin(), undefined)
  s.undo()
  assert.equal(visitOrigin(), undefined)
})

test('a return comparison keeps the pad that sent the note until the path changes', () => {
  const s = new Session(library.get('canopee').open().patch)
  const sendFrom = (name) => s.p.parts.find((b) => b.name === name).sends[0]
  const reply = sendFrom('Vowel')
  const bell = sendFrom('Bowl')
  s.select(s.owners.get(reply.id).pad)
  const lane = s.laneFor(bell.id)
  assert.equal(throughSend(s, reply, bell), bell)
  assert.equal(throughSend(s, bell, lane), bell)
  for (const effect of lane.fx) assert.equal(throughSend(s, bell, effect), bell)
  assert.equal(throughSend(s, bell, s.p.main), undefined)
  assert.equal(throughSend(s, undefined, lane), undefined)
  assert.equal(s.pad, s.owners.get(reply.id).pad)
})

test('a private envelope or multiplier keeps the other destinations on the original source', () => {
  for (const end of ['from', 'via']) {
    const s = new Session(library.get('sunroom').open().patch)
    const cutoff = s.p.links.find((l) => l.key === 'cut' && l.via)
    const original = s.byId.get(cutoff[end])
    const peer = s.p.links.find((l) => l !== cutoff && l.from === original.id)
    const v = { follow: { from: original.id } }
    editor.current = { s, v }
    const before = structuredClone(s.p)
    separateSource(cutoff, end).action()
    const own = s.byId.get(cutoff[end])
    assert.notEqual(own.id, original.id)
    assert.equal(own.kind, original.kind)
    assert.equal(v.follow.from, own.id)
    assert.equal(v.route, cutoff.id)
    assert.equal(peer.from, original.id)
    assert.deepEqual(cutoff, { ...before.links.find((l) => l.id === cutoff.id), [end]: own.id })
    s.undo()
    assert.deepEqual(s.p, before)
  }
})

test('a shared gesture keeps each hit together, including late connections and multipliers', () => {
  const s = new Session(library.get('ghosts').open().patch)
  const hand = s.p.mods.find((m) => m.name === 'Hand')
  const drag = s.p.pads.find((d) => d.name === 'Drag')
  const before = structuredClone(s.p)
  const links = paths(s.p, hand.id)
  const groups = routeGroups(s, links)
  const hits = groups.filter((group) => group.pad === drag)
  assert.deepEqual(
    hits.map((g) => g.part.name),
    ['First drag', 'Second drag']
  )
  assert.deepEqual(
    groups
      .flatMap((g) => g.links)
      .map((l) => l.id)
      .sort(),
    links.map((l) => l.id).sort()
  )
  for (const hit of hits) {
    assert.deepEqual(
      hit.links,
      links.filter((l) => s.partFor(l) === hit.part)
    )
    assert.ok(hit.links.some((l) => l.via === hand.id))
  }

  const [first, second] = hits
  assert.ok(second.links.some((l) => l.from === hand.id))
  const tilt = second.links.find((l) => l.key === 'tilt')
  const v = { route: tilt.id }
  editor.current = { s, v }
  assert.equal(nearbyRoute(hand.id, first.part, drag.id), tilt)
  assert.equal(
    nearbyRoute(hand.id, first.part),
    first.links.find((l) => l.key === 'tilt')
  )
  assert.equal(groupRoute(s, second, tilt), tilt)
  for (const mode of ['full', 'base', 'only']) {
    const candidate = listenRoute(s, tilt, hand.id, mode)
    assert.equal(candidate.pad.id, drag.id)
    assert.deepEqual(
      candidate.parts.map((b) => b.id),
      [second.part.id]
    )
  }
  assert.deepEqual(s.p, before)
})

test('Voice targets follow part order and resolve the same control only when unique', () => {
  const s = new Session(library.get('crowded').open().patch)
  const tide = s.p.mods.find((m) => m.name === 'Tide')
  const links = paths(s.p, tide.id)
  const groups = routeGroups(s, links.reverse())
  assert.deepEqual(
    groups.map((g) => g.part),
    s.p.parts
  )
  const [a, b] = groups.filter((g) => g.links.length > 1)
  const current = a.links.find((l) => l.key === 'cut')
  const target = b.links.find((l) => l.key === current.key)
  assert.equal(groupRoute(s, b, current), target)
  const first = b.links.find((l) => l !== target)
  const ambiguous = { links: [first, target, { ...target, id: 'other' }] }
  assert.equal(groupRoute(s, ambiguous, current), first)
})

function choices(s, name) {
  editor.current = { s, v: {} }
  const source = s.p.mods.find((m) => m.name === name)
  const links = paths(s.p, source.id)
  const { fields } = groupTargets(links.map(routePath))
  return editorGroups(s, routeGroups(s, links), fields)
}

test('a whole pad opens matching editors together and keeps the exact hit in focus', () => {
  const s = new Session(library.get('ghosts').open().patch)
  const before = structuredClone(s.p)
  const groups = choices(s, 'Hand')
  const hit = groups.find((g) => g.part.name === 'Second drag')
  const tilt = hit.links.find((l) => l.key === 'tilt')
  const { active, pad } = editorChoice(s, groups, tilt)
  assert.equal(active, hit)
  assert.equal(active.ids.size, 3)
  assert.equal(pad.length, 2)
  const all = editorSelection(s, groups, tilt)
  assert.deepEqual(
    all.paths,
    groups.flatMap((g) => g.links.map(routePath))
  )

  const selection = editorSelection(s, pad, tilt)
  assert.equal(selection.route, tilt)

  const { ids } = groupTargets(selection.paths)
  assert.equal(ids.length, 6)
  assert.deepEqual(
    ids.slice(0, 2),
    pad.map((g) => g.links.find((l) => l.key === 'tilt').to)
  )
  assert.deepEqual(s.p, before)

  s.select(hit.pad.id, 'B')
  const local = choices(s, 'Hand')
  assert.deepEqual(
    local.map((g) => g.part),
    pad.map((g) => g.part)
  )
  assert.equal(groupTargets(editorSelection(s, local, tilt).paths).multi, false)
})

test('a mixed selection keeps part order and excludes unselected fields', () => {
  const s = new Session(library.get('crowded').open().patch)
  const selected = choices(s, 'Tide').slice(-3)
  const current = selected.at(-1).links[0]
  const { paths, route } = editorSelection(s, selected, current)
  assert.equal(route, current)
  assert.equal(groupTargets(paths).ids.length, 4)
  assert.deepEqual(
    paths,
    selected.flatMap((g) => g.links.map(routePath))
  )
})
