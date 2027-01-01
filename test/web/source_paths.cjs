'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { play, difference } = require('./support/stereo.cjs')
const { host } = require('./support/host.cjs')
const { oscillators } = require('../../src/knf/patch/catalog.js')
const { addWire } = require('../../src/editor/model/oscillators.js')
const { groups } = require('../../src/editor/model/groups.js')
const { chain } = require('../../src/editor/model/chain.js')
const { build } = require('../../src/editor/model/create.js')
const { Session } = require('../../src/editor/model/session.js')
const { insertChoice, moveChoice, moveToGap } = require('../../src/editor/model/choices.js')
const {
  addPart,
  addSource,
  insert,
  publish,
  remove,
  replace,
  route
} = require('../../src/editor/model/compose.js')
const { copyParts, copySource, paste, pasteSource } = require('../../src/editor/model/transfer.js')
const { media, validate } = require('../../src/editor/model/material.js')
const { bank } = require('../../src/editor/model/bank.js')
const { branch } = require('../../src/editor/model/branch.js')
const { copy } = require('../../src/editor/model/patch.js')

function bass() {
  const p = build('Bend')
  p.main.level = -26
  const b = addPart(
    p,
    'osc',
    'Bass',
    '',
    { shape: 0, pitch: -12 },
    { wait: 3.7, a: 5, d: 25, s: 70, r: 19 }
  )
  const low = b.sources[0]
  const upper = addSource(p, b, 'osc', { shape: 2, unison: 4, detune: 12, level: 52 })
  return { p, b, low, upper }
}

const render = (p, node, outlet) => play(p, node, outlet)(3600)
test('polarity flips the stereo output and leaves a modulation input alone', () => {
  for (const kind of oscillators) {
    const p = build('Phase')
    const part = addPart(p, kind, 'Stack', '', { level: 33, pan: 17, unison: 3 })
    const [source] = part.sources
    const a = render(p)
    source.invert = 1
    const b = render(p)
    for (const key of ['samples', 'right']) {
      assert.ok(Math.max(...a[key]) > 0.001, kind)
      assert.equal(difference(a[key], b[key].map((x) => -x)), 0, kind)
    }
  }

  const { p, b, low, upper } = bass()
  upper.level = 0
  addWire(p, b, upper, low, { link: 1, depth: 45 })
  const before = render(p)
  upper.invert = 1
  assert.deepEqual(render(p).samples, before.samples)
  b.wires[0].on = 0
  assert.ok(difference(render(p).samples, before.samples) > 0.001)
})

test('switching back from negative gain crosses zero on a held note', () => {
  const { p, low, upper } = bass()
  low.invert = 1
  upper.on = 0
  const stable = host(p)
  const flip = host(p)
  for (const player of [stable, flip]) {
    player.on()
    player.render(6144)
  }
  flip.change(low, 'invert', 0)
  const [a] = stable.render(256)
  const [b] = flip.render(256)
  assert.equal(a[0], b[0])
  assert.ok(Math.abs(a[32]) > 1e-5)
  assert.equal(b[32], 0)
  assert.equal(difference(a.slice(64), b.slice(64).map((x) => -x)), 0)
})

test('a filtered stack and its dry sibling line up through a delayed amp', () => {
  const { p, b, low, upper } = bass()
  const dry = render(p)
  upper.on = 0
  const bottom = render(p)
  upper.on = 1
  const path = groups.addSources(p, b, [upper], 'Edge')
  const mix = groups.mixer(b)
  const filter = insert(p, path, 'sweep', { cut: 1400, q: 78, band: 70, morph: 41 })
  const before = render(p, mix, 'input')
  const full = render(p)
  const top = render(p, path)
  // silence the source while keeping the converter in the join.
  upper.on = 0
  const aligned = render(p)
  upper.on = 1
  const energy = (samples) => samples.reduce((sum, x) => sum + x * x, 0)
  assert.ok(Math.abs(energy(aligned.samples) / energy(bottom.samples) - 1) < 0.01)
  assert.ok(difference(top.samples, top.right) > 1e-4)
  assert.ok(difference(full.samples, dry.samples) > 1e-4)
  for (const key of ['samples', 'right']) {
    // grouping rounds each partial sum once before the final float addition.
    assert.ok(difference(before[key], dry[key]) < 1e-8)
    const sum = top[key].map((x, i) => x + aligned[key][i])
    assert.ok(difference(sum, full[key]) < 1e-7)
  }
  path.on = 0
  assert.deepEqual(render(p).samples, bottom.samples)
  path.on = 1
  mix.on = 0
  assert.ok(difference(render(p).samples, dry.samples) < 1e-8)
  mix.on = 1
  chain.split(p, filter)
  assert.deepEqual(render(p).right, full.right)
  const second = groups.addSources(p, b, [low], 'Low')
  groups.lanes(b).reverse()
  assert.deepEqual(render(p).samples, full.samples)
  groups.remove(p, second)
  assert.equal(low.output, undefined)
  assert.equal(upper.output, path.id)
  assert.deepEqual(render(p).samples, full.samples)
})

test('compare a filter on either oscillator or the sum using the same identity and assignments', () => {
  const { p, b } = bass()
  const filter = insert(p, b, 'filter', { cut: 650 }, 0)
  route(p, 'velocity', filter, 'cut', 12)
  publish(p, filter, 1, 'cut')
  const s = new Session(p)
  const [part] = s.group
  const [low, upper] = part.sources
  const [fx] = part.fx
  const move = (owner) => {
    const path = chain.movePaths(s.p, fx).find((path) => path.owner === owner)
    assert.ok(chain.canMoveTo(s.p, fx, path))
    const before = copy(s.p)
    const choice = moveChoice(s, fx, path)
    const trial = choice.hear().patch
    assert.deepEqual(s.p, before)
    assert.equal(choice.commit(), fx)
    assert.deepEqual(s.p, trial)
    assert.deepEqual(s.p.links, p.links)
    assert.deepEqual(s.p.automation, p.automation)
    return render(trial).samples
  }

  const combined = render(p).samples
  const top = move(upper)
  const [lane] = groups.lanes(part)
  assert.deepEqual(lane.fx, [fx])
  assert.equal(upper.output, lane.id)
  assert.equal(low.output, undefined)
  assert.ok(difference(top, combined) > 1e-4)

  const { paths } = chain.insertPaths(s.p, part, { owner: low })
  assert.equal(paths.find((path) => path.owner === part).index, 1)
  assert.ok(paths.some((path) => path.owner === lane))
  assert.ok(!paths.some((path) => path.owner === upper))

  const bottom = move(low)
  assert.equal(low.output, lane.id)
  assert.equal(upper.output, undefined)
  assert.ok(difference(top, bottom) > 1e-4)

  assert.deepEqual(move(part), combined)
  assert.equal(low.output, undefined)
  assert.deepEqual(part, b)
  s.undo()
  assert.deepEqual(render(s.p).samples, bottom)
  s.undo(true)
  assert.deepEqual(s.group[0], b)
})

test('an untouched single-source path behaves the same after saving, undo and redo', () => {
  const initial = new Session(bass().p)
  const [, upper] = initial.group[0].sources
  const fx = insertChoice(initial, upper, 'filter').commit()
  const s = new Session(media.open(media.pack(initial.p)).patch)
  const join = () => {
    const [part] = s.group
    const [[lane, source]] = chain.sourceLanes(s.p, part)
    assert.equal(source.id, upper.id)
    assert.equal(lane.fx[0].id, fx.id)
    moveToGap(s, s.byId.get(fx.id), { owner: part, index: 1 }).commit()
    assert.equal(groups.mixer(part), null)
    assert.equal(part.fx[0].id, fx.id)
  }
  join()
  s.undo()
  s.undo(true)
  assert.equal(groups.mixer(s.group[0]), null)
  s.undo()
  join()
})

test('moving past Amp or leaving an edited path keeps the source mixer', () => {
  for (const keep of ['manual', 'level', 'name', 'panel', 'depth', 'input', 'after']) {
    const { p, b, upper } = bass()
    if (keep === 'manual') groups.addSources(p, b, [upper], 'Edge')
    const s = new Session(p)
    const [part] = s.group
    const owner = groups.lanes(part)[0] || part.sources[1]
    const fx = insertChoice(s, owner, 'filter').commit()
    const [lane] = groups.lanes(part)
    if (keep === 'level') s.update(lane, 'level', 75)
    if (keep === 'name') lane.name = 'Bass'
    if (keep === 'panel') s.p.views = [{ name: 'Mix', pad: '', fields: [lane.id + '.level'] }]
    if (keep === 'depth') route(s.p, 'velocity', lane, 'level', -20)
    if (keep === 'input') groups.assign(part, [part.sources[0]], lane)
    const index = keep === 'after' ? 2 : 1
    const back = moveToGap(s, fx, { owner: part, index })
    const trial = back.hear().patch
    back.commit()
    assert.deepEqual(s.p, trial)
    assert.equal(s.byId.get(upper.id).output, lane.id, keep)
    assert.deepEqual(s.byId.get(lane.id).fx, [], keep)
    assert.equal(s.group[0].fx.at(-1).id, fx.id, keep)
  }
})

test('an untouched path can switch sources at capacity, with no new slot or silent redirection', () => {
  const { p, b } = bass()
  while (chain.freeSlots(p, b) > 2) insert(p, b, 'drive')
  const s = new Session(p)
  const [part] = s.group
  const [low, upper] = part.sources
  const [fx, other] = part.fx
  const move = (owner) => moveToGap(s, fx, { owner, index: 0 }).commit()
  move(upper)
  assert.equal(chain.freeSlots(s.p, part), 0)
  const dest = { owner: low, index: 0 }
  assert.ok(chain.canMoveTo(s.p, fx, dest))
  assert.ok(!chain.canMoveTo(s.p, other, dest))
  assert.ok(!chain.canMoveTo(s.p, part.amp, dest))
  assert.ok(!chain.canMoveTo(s.p, fx, { owner: upper, index: 0 }))
  assert.ok(!chain.canMoveTo(s.p, fx, { owner: part, index: 0 }))
  const serial = s.p.serial
  move(low)
  assert.equal(s.p.serial, serial)
  assert.equal(groups.destination(part, low).fx[0], fx)
  assert.equal(upper.output, undefined)
  s.update(groups.destination(part, low), 'level', 70)
  assert.ok(!chain.movePaths(s.p, fx).some((path) => path.owner === upper))
})

test('a split source keeps its band routing when moving an effect back to the join', () => {
  for (const dry of [true, false]) {
    const { p, b, upper } = bass()
    groups.addSources(p, b, [upper], 'Tone')
    if (dry) groups.assignBand(b, upper, null)
    const filter = insert(p, b, 'filter')
    const s = new Session(p)
    const [part] = s.group
    const source = part.sources[1]
    const fx = s.byId.get(filter.id)
    const gap = { owner: source, band: true, index: 0 }
    const { paths } = chain.insertPaths(s.p, part, gap)
    assert.ok(paths.some((path) => path.owner === source && path.band))
    const effect = moveToGap(s, fx, gap)
    const preview = effect.hear().patch
    effect.commit()
    assert.deepEqual(s.p, preview)
    const band = groups.destination(part, source, 'band')
    assert.equal(band.fx[0], fx)
    assert.equal(source.output, upper.output)
    moveToGap(s, fx, { owner: part, index: 1 }).commit()
    assert.equal(groups.destination(part, source, 'band'), band)
    assert.deepEqual(band.fx, [])
    assert.equal(part.fx[1], fx)
  }
})

test('a pre-amp filter can sustain after excitation and closes with the note', () => {
  const { p, b, upper } = bass()
  b.sources.shift()
  upper.unison = 1
  const path = groups.addSources(p, b, [upper], 'Ring')
  const filter = insert(p, path, 'sweep', { cut: 530, q: 100 })
  const more = play(p)
  const { post } = more(2500)
  post({ type: 'panel', changes: [{ id: upper.id, key: 'level', scope: '', value: 0 }] })
  const held = more(14000).samples
  assert.ok(held.subarray(11000).some((x) => Math.abs(x) > 0.001))
  post({ type: 'off', id: 'hit' })
  const tail = more(9000).samples
  assert.ok(tail.subarray(1300).every((x) => x === 0))
  chain.move(p, filter, b.fx)
  const outside = play(p)
  outside(2500).post({ type: 'off', id: 'hit' })
  const after = outside(9000).samples
  assert.ok(after.subarray(1300, 2300).some((x) => Math.abs(x) > 0.001))
  assert.ok(after.subarray(5000).every((x) => x === 0))
})

test('a source route belongs to its slot through swaps, copy, borrowing and deletion', () => {
  const { p, b, low, upper } = bass()
  const path = groups.addSources(p, b, [upper], 'Edge')
  const filter = insert(p, path, 'ladder', { cut: 912 })
  route(p, 'velocity', filter, 'cut', 15)
  replace(p, upper, 'table')
  assert.equal(upper.output, path.id)
  groups.assign(b, [upper], null)
  replace(p, upper, 'osc')
  assert.equal(upper.output, undefined)
  groups.assign(b, [upper], path)
  const clone = paste(p, copyParts(p, [b]))
  assert.notEqual(clone.sources[1].output, path.id)
  assert.deepEqual(groups.members(clone, groups.lanes(clone)[0]), [clone.sources[1]])
  const other = copySource(p, b, upper)
  const simple = pasteSource(p, other, b)
  assert.equal(simple.node.output, undefined)
  const wrong = copy(p)
  wrong.parts[1].sources[0].output = path.id
  assert.throws(() => validate(wrong))
  assert.throws(() => groups.assign(clone, [low], path))
  assert.equal(remove(p, path), true)
  assert.equal(groups.mixer(b), null)
  assert.equal(upper.output, undefined)
  assert.equal(
    p.links.some((l) => l.to === filter.id),
    false
  )
  validate(p)
})

test('routings on a held oscillator fade while fresh notes start on the selected path', () => {
  const { p, b, low } = bass()
  b.sources.pop()
  const path = groups.addSources(p, b, [], 'Silent')
  path.level = 0
  const next = groups.addSources(p, b, [], 'Other')
  const run = play(p)
  const dry = play(copy(p))
  const { post } = run(4903)
  dry(4903)
  const commit = () => post({ type: 'program', patch: p })
  const check = (n, weight) => {
    const y = run(n)
    const x = dry(n)
    const target = x.samples.map((v, i) => v * weight(i))
    assert.ok(difference(y.samples, target) < 1e-7)
  }
  groups.assign(b, [low], path)
  commit()
  check(37, (i) => 1 - i / 192)
  groups.lanes(b).reverse()
  commit()
  check(29, (i) => 1 - (37 + i) / 192)
  groups.assign(b, [low], next)
  commit()
  check(220, (i) => 1 - (66 / 192) * Math.max(0, 1 - i / 192))
  groups.assign(b, [low], path)
  commit()
  post({ type: 'on', key: 71, v: 93, id: 'fresh' })
  check(530, (i) => Math.max(0, 1 - i / 192))
})

test('one pitch gesture transposes the stack, its filter and the clean oscillator together', () => {
  const { p, b, upper } = bass()
  const path = groups.addSources(p, b, [upper], 'Top')
  insert(p, path, 'sweep', { cut: 693, key: 100, q: 55 })
  insert(p, b, 'filter', { cut: 2400, key: 78, q: 46 })
  const raised = copy(p)
  raised.parts[0].amp.pitch = 12
  const { engine } = require('./setup.cjs')
  function playAt(patch, key) {
    const player = engine(48000)
    player.message({ type: 'program', patch: validate(patch), restart: true })
    player.message({ type: 'on', key, v: 90, id: 'a' })
    const left = new Float32Array(8551)
    player.render(left, new Float32Array(left.length))
    return [left, player.info().timing[b.id].pitch]
  }
  const [reference, referencePitch] = playAt(p, 55)
  const [octave, pitch] = playAt(raised, 43)
  assert.deepEqual(octave, reference)
  assert.equal(referencePitch, pitch)
  const bend = route(p, 'velocity', b.amp, 'pitch', 12)
  const [moved, bent] = playAt(p, 43)
  assert.ok(bent > 43 && bent < 55)
  assert.ok(difference(moved, reference) > 0.001)
  bend.amount = 0
  assert.equal(playAt(p, 43)[1], 43)
})

function divided(kind) {
  const p = build('Split')
  p.main.level = -18
  const b = addPart(
    p,
    kind,
    'Pipe',
    '',
    kind === 'wave'
      ? { unison: 5, detune: 15, stereo: 85, low: 76, top: 91, split: 6, width: 10 }
      : { tune: 1.3, gain: 6 },
    { a: 1, s: 100 }
  )
  const m = b.sources[0]
  route(p, 'velocity', m, 'level', -13)
  return { p, b, m }
}

test('the two monitors on a source add back to the sound before processing', () => {
  for (const kind of ['wave', 'bank']) {
    const { p, m } = divided(kind)
    const whole = render(p, m)
    const rest = render(p, m, 'rest')
    const band = render(p, m, 'band')
    for (const key of ['samples', 'right']) {
      assert.ok(difference(rest[key], whole[key]) > 1e-4)
      assert.ok(difference(band[key], whole[key]) > 1e-4)
      const joined = rest[key].map((v, i) => v + band[key][i])
      assert.ok(difference(joined, whole[key]) < 1e-7)
    }
  }
})

test('a Peak path carries only the focus after stacking, even with its gain at zero dB', () => {
  for (const kind of ['osc', 'pulse']) {
    const p = build('Isolate')
    p.main.level = -18
    const b = addPart(p, kind, 'Brass', '', {
      unison: 5,
      detune: 18,
      stereo: 85,
      level: 44,
      peakRatio: 2,
      peakWidth: 0.38
    })
    const m = b.sources[0]
    const whole = render(p)
    const raw = render(p, m)
    const focus = render(p, m, 'band')
    const rest = render(p, m, 'rest')
    const lane = groups.addBand(p, b, m, 'Bite')
    const joined = render(p)
    const alone = render(p, lane)
    assert.ok(difference(focus.samples, focus.right) > 1e-5)

    m.peakGain = -12
    const quieter = render(p, lane)
    lane.on = 0
    const notch = render(p)
    m.peakGain = 6
    const louder = render(p)
    for (const side of ['samples', 'right']) {
      const sum = rest[side].map((x, i) => x + focus[side][i])
      assert.ok(difference(sum, raw[side]) < 1e-7)
      assert.ok(difference(joined[side], whole[side]) < 1e-7)
      assert.ok(difference(notch[side], louder[side]) < 1e-7)
      assert.ok(difference(alone[side], quieter[side]) > 1e-4)
      const scaled = alone[side].map((x) => x * 10 ** (-12 / 20))
      assert.ok(difference(scaled, quieter[side]) < 1e-7)
    }
  }
})

test('a spectrum sweep follows the sounding stack without moving its real outlets', () => {
  for (const kind of ['osc', 'pulse', 'table']) {
    const p = build('Sweep')
    p.main.level = -20
    const b = addPart(p, kind, 'Keys', '', {
      unison: 3,
      detune: 20,
      stereo: 90,
      peakRatio: 2,
      peakWidth: 0.26
    })
    const [m] = b.sources
    const listen = (ratio) => play(p, m, 'peak', ratio)(4096)
    const first = listen(2)
    const next = listen(3.125)
    assert.ok(difference(first.samples, first.right) > 1e-5)
    assert.ok(difference(first.samples, next.samples) > 1e-4)
    if (kind !== 'table') {
      const actual = play(p, m, 'band')(4096)
      for (const ch of ['samples', 'right']) assert.ok(difference(first[ch], actual[ch]) < 1e-7)
      const lane = groups.addBand(p, b, m, 'Colour')
      insert(p, lane, 'drive')
    }

    m.peakGain = 8
    const held = play(p)
    const steady = play(p)
    const { post } = held(129)
    steady(129)
    for (const index of [1, 3.125, 4, 9, 2]) {
      post({ type: 'listen', id: m.id, band: 'peak', index })
      held(573)
      steady(573)
    }
    post({ type: 'listen', id: '' })
    const returned = held(2048)
    const reference = steady(2048)
    for (const ch of ['samples', 'right'])
      assert.ok(difference(returned[ch].subarray(1536), reference[ch].subarray(1536)) < 1e-7)
  }
})

test('the last unison voice and the spectrum sweep have independent filter histories', () => {
  const p = build('Switch')
  p.main.level = -22
  const b = addPart(p, 'osc', 'Lead', '', {
    unison: 16,
    detune: 50,
    stereo: 90,
    peakRatio: 2,
    peakGain: 15,
    peakWidth: 0.16
  })
  const [m] = b.sources
  const voice = { band: 'member', index: 16 }
  const sweep = { band: 'peak', index: 2 }
  function switchTo(target, previous = {}) {
    const stream = play(p, m, previous.band, previous.index)
    const { post } = stream(4889)
    post({ type: 'listen', id: m.id, ...target })
    // let the join from the previous signal finish.
    return stream(4096).samples.subarray(192)
  }
  assert.ok(difference(switchTo(voice), switchTo(voice, sweep)) < 1e-7)
  assert.ok(difference(switchTo(sweep), switchTo(sweep, voice)) < 1e-7)
})

test('a harmonic outlet rejoins at unity and hears only its own insert', () => {
  for (const kind of ['wave', 'bank']) {
    const { p, b, m } = divided(kind)
    const whole = render(p)
    const upper = groups.addBand(p, b, m, 'Air')
    const bare = render(p)
    const isolated = render(p, upper)
    upper.on = 0
    const body = render(p)
    upper.on = 1
    const colour = insert(p, upper, 'filter', { cut: 545, q: 0 })
    const wet = render(p)
    const filtered = render(p, upper)
    assert.deepEqual(groups.bandMembers(b, upper), [m])
    for (const key of ['samples', 'right']) {
      assert.ok(difference(bare[key], whole[key]) < 1e-7)
      assert.ok(difference(whole[key], body[key]) > 1e-3)
      assert.ok(difference(whole[key], isolated[key]) > 1e-3)
      assert.ok(difference(wet[key], whole[key]) > 1e-3)
      assert.ok(
        difference(
          wet[key],
          body[key].map((v, i) => v + filtered[key][i])
        ) < 1e-7
      )
    }
    colour.on = 0
    assert.deepEqual(render(p).samples, bare.samples)
    const lower = groups.addSources(p, b, [m], 'Body')
    lower.on = 0
    assert.deepEqual(render(p).samples, isolated.samples)
    lower.on = 1
    const before = render(p)
    const second = kind === 'bank' ? bank.extract(p, b, m) : branch.split(p, b, m)
    assert.equal(m.output, lower.id)
    assert.equal(m.bandOutput, undefined)
    assert.equal(second.output, upper.id)
    assert.equal(second.bandOutput, undefined)
    assert.ok(difference(before.samples, render(p).samples) < 1e-7)
  }
})
test('band paths survive exchanging, remapping and routing just the remainder', () => {
  const { p, b, m } = divided('bank')
  const top = groups.addBand(p, b, m, 'Top')
  const lower = groups.addSources(p, b, [m], 'Body')
  replace(p, m, 'osc')
  assert.equal(m.bandOutput, undefined)
  validate(p)
  replace(p, m, 'bank')
  assert.equal(m.bandOutput, top.id)
  const clone = paste(p, copyParts(p, [b]))
  const dup = clone.sources[0]
  assert.equal(dup.bandOutput, groups.lanes(clone)[0].id)
  assert.equal(dup.output, groups.lanes(clone)[1].id)
  const bad = copy(p)
  bad.parts[1].sources[0].bandOutput = top.id
  assert.throws(() => validate(bad))
  const simple = pasteSource(p, copySource(p, b, m), b).node
  assert.equal(simple.bandOutput, undefined)
  groups.assignBand(b, m, null)
  assert.equal(m.bandOutput, '')
  assert.deepEqual(groups.bandMembers(b), [m])
  groups.assignBand(b, m, top)
  groups.remove(p, top)
  assert.equal(m.output, lower.id)
  assert.equal(m.bandOutput, '')
  groups.remove(p, lower)
  assert.equal(m.bandOutput, undefined)
  validate(p)
})

test('a key pressed between two outlet moves only follows the second fade', () => {
  const { p, b, m } = divided('bank')
  b.amp.a = 0.1
  // make the remainder the only audible signal
  m.partials.group.fill(0)
  const off = groups.addSources(p, b, [], 'Off')
  const air = groups.addBand(p, b, m, 'Air')
  off.level = 0

  const keyed = play(p)
  const { post } = keyed(3701)
  groups.assign(b, [m], off)
  post({ type: 'program', patch: p })
  keyed(27)
  post({ type: 'on', key: 62, v: 109, id: 'second' })
  keyed(26)
  groups.assignBand(b, m, null)
  post({ type: 'program', patch: p })
  const after = keyed(192)
  const dry = copy(p)
  groups.assign(dry.parts[0], dry.parts[0].sources, null)
  const control = play(dry)
  control(3701 + 53)
  const expected = control(192)
  assert.equal(air.level, 100)
  assert.ok(
    difference(
      after.samples,
      expected.samples.map((v, i) => v * Math.max(0, 1 - (i + 53) / 192))
    ) < 1e-7
  )
})
