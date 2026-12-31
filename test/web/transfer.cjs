'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library, renderNote } = require('./setup.cjs')
const { imprintBands } = require('../../src/knf/patch/catalog.js')
const { pasteChoice, drawingChoices, copyImprint } = require('../../src/editor/model/choices.js')
const { replace, insert, addMod, route } = require('../../src/editor/model/compose.js')
const { media, validate } = require('../../src/editor/model/material.js')
const { read, lookup, incoming, copy } = require('../../src/editor/model/patch.js')
const { Session } = require('../../src/editor/model/session.js')
const { choke } = require('../../src/editor/model/choke.js')
const {
  copyInsert,
  pasteInsert,
  copyPad,
  copyParts,
  paste,
  pastePad
} = require('../../src/editor/model/transfer.js')
const { forStroke } = require('../../src/editor/model/selection.js')
const { translate } = require('../../src/editor/model/translate.js')

const patch = (key) => library.get(key).open().patch

test('borrow tap spacing without replacing the clock, return or connections', () => {
  const from = patch('porcelain')
  const fx = insert(from, null, 'echo', { tapAt1: 30, tapLevel1: 84, tapPan1: -60, tapLevel8: 0 })
  insert(from, fx, 'drive')
  const bundle = copyInsert(from, fx)
  const p = patch('latch')
  const delay = insert(p, null, 'echo', { time: 1250, sync: 1, feedback: 65 })
  insert(p, delay, 'shifter')
  route(p, 'wheel', delay, 'tapLevel1', -55)
  const s = new Session(p)
  const before = copy(s.p)
  const options = () => drawingChoices(s, s.byId.get(delay.id), bundle)
  const [{ name, key, choice }] = options()
  assert.equal(name, 'Paste taps')
  assert.equal(key, 'tapLevel1')
  const heard = choice.hear().patch
  assert.deepEqual(s.p, before)
  choice.commit()
  assert.deepEqual(s.p, heard)
  const expected = copy(before)
  Object.assign(lookup(expected, delay.id), {
    tapAt1: 30,
    tapLevel1: 84,
    tapPan1: -60,
    tapLevel8: 0
  })
  assert.deepEqual(s.p, expected)
  assert.deepEqual(options(), [])
  s.undo()
  assert.deepEqual(s.p, before)
})

test('Copied walls can set a delay rhythm while clock, tuning, routing and feedback stay put', () => {
  const from = patch('porcelain')
  const room = insert(from, null, 'room', { distance: 62, position: 25 })
  const p = patch('latch')
  const delay = insert(p, null, 'echo', { time: 750, tapTune1: 7, feedback: 42 })
  const loop = insert(p, delay, 'drive')
  route(p, 'wheel', delay, 'tapLevel1', -37)
  const s = new Session(p)
  const before = copy(s.p)
  const choices = () => drawingChoices(s, s.byId.get(delay.id), copyInsert(from, room))
  const [{ choice, name }] = choices()
  assert.equal(name, 'Paste reflections')
  const heard = choice.hear().patch
  assert.deepEqual(s.p, before)
  const applied = choice.commit()
  assert.deepEqual(s.p, heard)
  assert.equal(applied.time, 750)
  assert.equal(applied.feedback, 42)
  assert.equal(applied.tapTune1, 7)
  assert.equal(applied.fx[0].id, loop.id)
  assert.ok(applied.tapAt1 > 0 && applied.tapAt1 < 50)
  assert.deepEqual(s.p.links, before.links)
  assert.deepEqual(choices(), [])
  s.undo()
  assert.deepEqual(s.p, before)
})

test('a copied curve can go onto just one stroke, and an Imprint keeps its own pitch', () => {
  const p = patch('latch')
  const a = insert(p, p.parts[0], 'eq', { gain2: 7, freq2: 2900 })
  const b = insert(p, p.parts[0], 'eq', { depth: -60 })
  const fx = insert(p, null, 'imprint', { shift: -12 })
  const s = new Session(p)
  s.select(p.parts[0].pad, 'B')
  const bundle = copyInsert(p, a)
  const eq = s.byId.get(b.id)
  const [curve] = drawingChoices(s, eq, bundle)
  assert.equal(curve.name, 'Paste curve')
  const trial = curve.choice.hear()
  curve.choice.commit()
  assert.deepEqual(s.p, trial.patch)
  const target = s.byId.get(b.id)
  assert.equal(s.val(target, 'freq2'), 2900)
  assert.equal(s.val(target, 'depth'), -60)
  assert.equal(target.gain2, 0)
  const source = s.byId.get(a.id)
  s.select(p.parts[0].pad, '')
  assert.equal(s.val(target, 'gain2'), 0)
  // B already matches the receiving curve. Only A would change it.
  const options = drawingChoices(s, source, copyInsert(s.p, target))
  assert.deepEqual(options.map((o) => o.name), ['Paste curve · ' + s.padData.main])
  const tone = s.byId.get(fx.id)
  assert.deepEqual(drawingChoices(s, tone, bundle), [])
  const [option] = drawingChoices(s, tone, copyImprint(imprintBands.map(() => -4)))
  assert.equal(option.name, 'Paste tone')
  const result = option.choice.commit()
  assert.equal(result.shift, -12)
  assert.equal(result.motion, 0)
  assert.equal(result.band1, -4)
})

test('paste a processor or a whole split onto the ghost without changing the main stroke', () => {
  for (const key of ['porcelain', 'kiln']) {
    const from = patch(key)
    const copyFrom = from.parts[0].fx[0]
    const data = copyInsert(from, copyFrom)
    const s = new Session(patch('latch'))
    const before = copy(s.p)
    const d = s.padData
    const hit = (alt) => renderNote(s.p, { frames: 14000, keys: [d.key], pad: d.id, alt })
    const main = hit(false),
      ghost = hit(true)
    s.select(d.id, 'B')
    const choice = pasteChoice(s, s.group[0], data)
    const trial = choice.hear()
    assert.deepEqual(s.p, before)
    assert.equal(trial.scope, 'B')
    const node = choice.commit()
    assert.deepEqual(s.p, trial.patch)
    assert.equal(node.kind, copyFrom.kind)
    assert.deepEqual(s.p.seq, before.seq)
    assert.deepEqual(s.p.automation, before.automation)
    assert.deepEqual(hit(false), main)
    assert.ok(hit(true).some((x, i) => Math.abs(x - ghost[i]) > 0.01))
    assert.deepEqual(media.open(media.pack(s.p)).patch, s.p)

    s.undo()
    assert.deepEqual(s.p, before)
    s.undo(true)
    assert.deepEqual(s.p, trial.patch)
  }
})

test('borrow just the ring and its movements, independently on every paste', () => {
  const p = patch('porcelain')
  const data = copyInsert(p, p.parts[0].fx[0])
  assert.ok(data.mods.length > 0)
  assert.equal(
    data.mods.some((m) => m.name === 'Air'),
    false
  )
  assert.equal(data.parts, undefined)
  const stage = insert(p, p.parts[0], 'parallel')
  const first = pasteInsert(p, data, stage.lanes[0])
  const second = pasteInsert(p, data, stage.lanes[1])
  assert.notEqual(first.name, second.name)
  const macro = (fx) => incoming(p, fx.id, 'decay')[0].from
  assert.equal(new Set([macro(p.parts[0].fx[0]), macro(first), macro(second)]).size, 3)
  first.modes.lengths[1] = 2
  assert.equal(second.modes.lengths[1], data.processor.modes.lengths[1])
  assert.notEqual(second.modes.lengths[1], first.modes.lengths[1])
  validate(p)
})

test('a parked filter retains its stroke-specific modulation through a copied split', () => {
  const p = patch('emptyKit'),
    b = p.parts[0]
  const split = insert(p, b, 'parallel')
  const filter = insert(p, split.lanes[1], 'filter')
  const movement = addMod(p, 'macro', 'Lift')
  const link = route(p, movement, filter, 'cut', 18)
  p.local[b.pad + 'B'] = { [link.id + '.amount']: -5, [filter.id + '.cut']: 607 }
  replace(p, filter, 'drive')
  const data = copyInsert(p, split)
  assert.deepEqual(data.strokeNames, ['Head', 'Rim'])
  const voice = patch('init')
  assert.throws(() => pasteInsert(voice, data, voice.parts[0]), /stroke/)
  const tuned = pasteInsert(voice, forStroke(data, 'B'), voice.parts[0]).lanes[1].fx[0]
  replace(voice, tuned, 'filter')
  assert.equal(tuned.cut, 607)
  assert.equal(incoming(voice, tuned.id, 'cut')[0].amount, -5)
  validate(voice)

  const kit = patch('latch'),
    tom = kit.parts[1]
  const both = pasteInsert(kit, data, tom).lanes[1].fx[0]
  replace(kit, both, 'filter')
  const restored = incoming(kit, both.id, 'cut')[0]
  assert.equal(read(kit, both, 'cut', tom.pad + 'B'), 607)
  assert.equal(read(kit, restored, 'amount', tom.pad + 'B'), -5)
  assert.equal(read(kit, restored, 'amount', tom.pad + 'A'), 18)
  validate(kit)
})

test('a stereo processor belongs on the bus and an output assignment stays with its parts', () => {
  const p = library.get('latch').open().other
  assert.throws(() => copyInsert(p, p.bus[0]), /effect/)
  const room = copyInsert(p, p.bus[0].lanes[0].fx[0])
  const s = new Session(patch('init'))
  const before = copy(s.p)
  assert.throws(() => pasteChoice(s, s.p.parts[0], room).commit(), /stereo/)
  assert.deepEqual(s.p, before)
  const stage = s.edit('Split', (p) => insert(p, null, 'parallel'))
  const path = stage.lanes[1]
  path.level = 0
  const choice = pasteChoice(s, path, room)
  const preview = choice.hear()
  assert.equal(preview.monitor, path.id)
  choice.commit()
  assert.deepEqual(s.p, preview.patch)
  assert.equal(path.fx[0].kind, 'room')
})

test('two imported parts share one independent rule and leave the host performance alone', () => {
  const source = patch('relay')
  const skip = source.mods.find((m) => m.kind === 'repeat')
  skip.channel = 4
  const bundle = copyParts(source, source.parts.slice(1))
  assert.equal(bundle.mods.filter((m) => m.kind === 'repeat').length, 1)

  const target = patch('relay')
  const s = new Session(target)
  s.pasteParts(bundle)
  const [wire, contact] = s.p.parts.slice(-2)
  assert.equal(wire.rule, contact.rule)
  assert.notEqual(wire.rule, skip.id)
  const rule = s.byId.get(wire.rule)
  assert.deepEqual(rule.grid, skip.grid)
  assert.equal(rule.channel, 0)
  assert.equal(skip.channel, 4)
  assert.deepEqual(s.p.seq, target.seq)
  assert.deepEqual(s.p.automation, target.automation)
  assert.deepEqual(s.p.bus, target.bus)
  assert.equal(s.p.mods.length, target.mods.length + bundle.mods.length)
  assert.equal(s.p.links.length, target.links.length + bundle.links.length)

  const expected = media.pack(s.p)
  s.undo()
  assert.deepEqual(s.p, target)
  s.undo(true)
  assert.deepEqual(media.pack(s.p), expected)
  rule.grid[0].pitch += 1
  assert.notEqual(rule.grid[0].pitch, skip.grid[0].pitch)
})

test('a pad owns its pitch routes independently of transfers of its parts', () => {
  const source = patch('kit')
  const d = source.pads[0]
  const lift = addMod(source, 'macro', 'Lift')
  route(source, lift, d, 'note', 5)
  const parts = source.parts.filter((b) => b.pad === d.id)
  const partial = copyParts(source, parts)
  assert.ok(!partial.links.some((l) => l.to === d.id))
  assert.ok(!partial.mods.some((m) => m.id === lift.id))

  const bundle = copyPad(source, d)
  const p = patch('hold')
  const pad = pastePad(p, bundle)
  const [link] = incoming(p, pad.id, 'note')
  assert.equal(link.amount, 5)
  assert.equal(lookup(p, link.from).name, lift.name)
  assert.equal(media.open(media.pack(p)).patch.links.find((l) => l.id === link.id).to, pad.id)
  const linked = pastePad(source, bundle, true)
  assert.equal(incoming(source, linked.id, 'note')[0].from, lift.id)
  validate(source)
})

test('a whole pad carries its choke direction through audition, file, undo and duplicate', () => {
  const source = patch('heelToe')
  const cut = source.pads.find((d) => d.name === 'Cut')
  const bundle = copyPad(source, cut)
  const s = new Session(patch('emptyKit'))
  const trial = s.audition(bundle)
  const pad = s.edit('Add pad', (p) => pastePad(p, bundle))
  assert.deepEqual(trial.patch, s.p)
  assert.equal(pad.choke, 'Bass')
  assert.equal(pad.chokeMode, 'send')
  assert.deepEqual(media.open(media.pack(s.p)).patch, s.p)
  const twin = pastePad(copy(source), bundle, true)
  assert.equal(twin.chokeMode, 'send')

  s.edit('Change group', () => choke.set(pad, 'Hat'))
  assert.equal(pad.chokeMode, 'send')
  s.edit('Remove group', () => choke.set(pad, ''))
  assert.equal(Object.hasOwn(pad, 'chokeMode'), false)
  s.undo()
  assert.equal(s.p.pads.at(-1).chokeMode, 'send')
  s.undo(true)
  assert.equal(s.p.pads.at(-1).choke, '')
})

test('a damper belongs to the receiving pad across strokes, copies and comparisons', () => {
  const source = patch('kit')
  const pad = source.pads[3]
  delete pad.cutAt
  const s = new Session(media.open(media.pack(source)).patch)
  s.select(pad.id, 'B')
  assert.equal(s.padData.cutAt, 1)
  s.param(s.padData, 'cutAt').set(91)
  assert.equal(s.padData.cutAt, 91)
  s.undo()
  assert.equal(s.padData.cutAt, 1)
  s.undo(true)
  const bundle = copyPad(s.p, s.padData)
  assert.equal(pastePad(patch('emptyKit'), bundle).cutAt, 91)
  s.duplicate()
  s.param(s.padData, 'cutAt').reset()
  const file = media.comparison(s, {})
  assert.deepEqual(
    file.sides.map((p) => p.pads[3].cutAt),
    [91, 1]
  )
  media.open(file)
})

test('mutual groups need no metadata and invalid directions cannot enter a kit', () => {
  const p = patch('kit')
  const hat = p.pads[2]
  const original = copy(hat)
  choke.set(hat, hat.choke, 'receive')
  validate(p)
  choke.set(hat, hat.choke, 'both')
  assert.deepEqual(hat, original)
  for (const bad of ['maybe', '', 1, null]) {
    hat.chokeMode = bad
    assert.throws(() => validate(p), /choke mode/i)
  }
  hat.chokeMode = 'send'
  hat.choke = ''
  assert.throws(() => validate(p), /group/i)
})

test('move two ghost layers to just the first stroke of another pad', () => {
  const kit = patch('kit')
  const parts = kit.parts.slice(0, 2)
  const bundle = copyParts(kit, parts, 'B')
  const target = patch('emptyKit')
  const s = new Session(target)
  s.select(s.pad, 'A')
  const audition = s.audition(bundle)
  assert.deepEqual(s.p, target)
  assert.notEqual(audition.pad, s.padData)
  s.pasteParts(bundle)
  assert.deepEqual(audition.patch, s.p)
  const [shell, wires] = s.group.slice(-2)
  assert.equal(shell.amp.d, 133)
  assert.equal(wires.amp.d, 157)
  for (const part of [shell, wires]) {
    assert.equal(s.val(part, 'on'), 1)
    assert.equal(read(s.p, part, 'on', s.pad + 'B'), 0)
  }
  s.undo()
  assert.deepEqual(s.p, target)
  assert.throws(
    () => copyParts(kit, [parts[0], kit.parts.find((b) => b.pad !== parts[0].pad)]),
    /one pad/
  )
})

test('one stroke carries its sample references through a parked engine and a file round trip', () => {
  const source = patch('hold')
  const [layer] = source.parts
  const [take] = layer.sources
  const scope = layer.pad + 'B'
  const asset = { id: 'deepTap' }
  source.local[scope][take.id + '.asset'] = asset
  replace(source, take, 'osc')
  const data = copyParts(source, [layer], 'B')
  asset.id = 'shell'
  assert.deepEqual(data.strokes, {})
  assert.equal(data.parts[0].sources[0].variants.take.asset.id, 'deepTap')

  const target = patch('emptyKit')
  const b = paste(target, data, target.pads[0].id)
  const file = media.pack(target)
  assert.deepEqual(
    file.recordings.map((r) => r.id),
    ['deepTap']
  )
  const reopened = media.open(file).patch
  const m = lookup(reopened, b.sources[0].id)
  replace(reopened, m, 'take')
  assert.equal(m.asset.id, 'deepTap')
  validate(reopened)
})

test('translating a whole pad preserves shared effect routes parked outside its parts', () => {
  const source = patch('emptyKit')
  const effect = insert(source, null, 'filter')
  const mod = addMod(source, 'env', 'Dark')
  route(source, mod, effect, 'cut', 4)
  replace(source, effect, 'drive')
  const p = translate.asVoice(source, source.pads[0].id, false).patch
  replace(p, lookup(p, effect.id), 'filter')
  assert.equal(incoming(p, effect.id, 'cut')[0].from, mod.id)
  validate(p)
})

test('every factory side can lend all the parts of a key or pad without linking the two patches', () => {
  for (const preset of library.values()) {
    const { patch: p, other } = preset.open()
    for (const source of [p, other].filter(Boolean)) {
      const before = copy(source)
      for (const pad of source.pads.length ? source.pads : [null]) {
        const target = new Session(patch(pad ? 'emptyKit' : 'init'))
        const parts = source.parts.filter((b) => b.pad === (pad?.id || ''))
        const data = copyParts(source, parts)
        const trial = target.audition(data)
        assert.equal(target.state.past.length, 0)
        assert.equal(target.group.length, 1)
        target.pasteParts(data)
        assert.deepEqual(target.p, trial.patch)
        assert.equal(target.group.length, 1 + parts.length)
        const file = media.pack(target.p)
        assert.deepEqual(media.open(file).patch, target.p)
      }
      assert.deepEqual(source, before)
    }
  }
})

test('borrowing a layered stroke leaves its muted layers available but silent', () => {
  const source = patch('kit')
  const parts = source.parts.slice(0, 2)
  parts[0].on = 0
  const suffix = parts[0].pad + 'A'
  source.local[suffix] = {
    ...source.local[suffix],
    [parts[0].id + '.on']: 1,
    [parts[1].id + '.on']: 0
  }
  const data = copyParts(source, parts, 'A')

  const s = new Session(patch('emptyKit'))
  s.select(s.pad, 'B')
  const trial = s.audition(data)
  s.pasteParts(data)
  assert.deepEqual(s.p, trial.patch)
  const added = s.group.slice(-2)
  assert.deepEqual(
    added.map((b) => s.val(b, 'on')),
    [1, 0]
  )
  assert.deepEqual(
    added.map((b) => read(s.p, b, 'on', s.pad + 'A')),
    [0, 0]
  )
  assert.deepEqual(
    added.map((b) => b.on),
    [0, 0]
  )
  s.undo()
  assert.deepEqual(s.p, s.initial[0])
})

test('a clipboard stroke resolves active and parked settings even after the kit changes', () => {
  const kit = patch('hold')
  const [b] = kit.parts
  const [take] = b.sources
  const key = b.pad + 'B'
  kit.local[key][take.id + '.asset'] = { id: 'deepTap' }
  replace(kit, take, 'osc')
  b.on = 0
  kit.local[key][b.id + '.on'] = 1
  const data = copyParts(kit, [b])
  const expected = copyParts(kit, [b], 'B')
  const target = new Session(patch('init'))
  assert.throws(() => target.pasteParts(data), /stroke/i)
  assert.deepEqual(target.p, target.initial[0])
  kit.local[key][b.id + '.on'] = 0
  const rim = forStroke(data, 'B')
  assert.deepEqual(rim, expected)
  assert.equal(forStroke(data, 'A').parts[0].on, 0)
  assert.equal(rim.parts[0].on, 1)
  const layer = target.pasteParts(rim)
  assert.equal(layer.on, 1)
  const sound = layer.sources[0]
  target.swapModule(sound, 'take')
  assert.equal(target.byId.get(sound.id).asset.id, 'deepTap')
  assert.deepEqual(target.p.local, {})
  validate(target.p)
})

test('every pad stroke and voice can lend its parts to the other instrument', () => {
  function check(source, parts, scope, target, destination) {
    const s = new Session(target)
    s.select(s.pad, destination)
    const data = copyParts(source, parts, scope)
    const { patch: trial } = s.audition(data)
    s.pasteParts(data)
    assert.deepEqual(s.p, trial)
    assert.deepEqual(s.p.seq, target.seq)
    assert.deepEqual(s.p.bus, target.bus)
    assert.deepEqual(s.p.automation, target.automation)
    assert.deepEqual(media.open(media.pack(s.p)).patch, s.p)

    const added = s.group.slice(-parts.length)
    for (const [i, b] of added.entries()) {
      const original = parts[i]
      const from = scope === 'both' ? '' : original.pad + scope
      const value = (m, key) => read(source, m, key, from)
      assert.equal(s.val(b, 'on'), value(original, 'on'))
      assert.equal(s.val(b, 'velLow'), value(original, 'velLow'))
      assert.equal(s.val(b, 'velHigh'), value(original, 'velHigh'))
      assert.equal(s.val(b.amp, 'd'), value(original.amp, 'd'))
      if (destination) assert.equal(read(s.p, b, 'on', s.pad + 'A'), 0)
    }
    s.undo()
    assert.deepEqual(s.p, target)
  }

  const voice = patch('init')
  const drum = patch('emptyKit')
  for (const preset of library.values()) {
    const { patch: p, other } = preset.open()
    for (const source of [p, other].filter(Boolean)) {
      const before = copy(source)
      if (source.device === 'Voice') check(source, source.parts, 'both', drum, 'B')
      for (const pad of source.pads) {
        const parts = source.parts.filter((b) => b.pad === pad.id)
        for (const scope of ['A', 'B']) check(source, parts, scope, voice, '')
      }
      assert.deepEqual(source, before)
    }
  }
})
