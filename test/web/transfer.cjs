'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const M = require('./setup.cjs')

const patch = (key) => M.library.get(key).open().patch

test('two imported parts share one independent rule and leave the host performance alone', () => {
  const source = patch('relay')
  const skip = source.mods.find((m) => m.kind === 'repeat')
  skip.channel = 4
  const bundle = M.copyParts(source, source.parts.slice(1))
  assert.equal(bundle.mods.filter((m) => m.kind === 'repeat').length, 1)

  const target = patch('relay')
  const s = new M.Session(target)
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
  assert.deepEqual(s.p.echo, target.echo)
  assert.equal(s.p.mods.length, target.mods.length + bundle.mods.length)
  assert.equal(s.p.links.length, target.links.length + bundle.links.length)

  const expected = M.media.pack(s.p)
  s.undo()
  assert.deepEqual(s.p, target)
  s.undo(true)
  assert.deepEqual(M.media.pack(s.p), expected)
  rule.grid[0].pitch += 1
  assert.notEqual(rule.grid[0].pitch, skip.grid[0].pitch)
})

test('move two ghost layers to just the first stroke of another pad', () => {
  const kit = patch('kit')
  const parts = kit.parts.slice(0, 2)
  const bundle = M.copyParts(kit, parts, 'B')
  const target = patch('emptyKit')
  const s = new M.Session(target)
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
    assert.equal(M.read(s.p, part, 'on', s.pad + 'B'), 0)
  }
  s.undo()
  assert.deepEqual(s.p, target)
  assert.throws(
    () => M.copyParts(kit, [parts[0], kit.parts.find((b) => b.pad !== parts[0].pad)]),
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
  M.replace(source, take, 'osc')
  const data = M.copyParts(source, [layer], 'B')
  asset.id = 'shell'
  assert.deepEqual(data.strokes, {})
  assert.equal(data.parts[0].sources[0].variants.take.asset.id, 'deepTap')

  const target = patch('emptyKit')
  const b = M.paste(target, data, target.pads[0].id)
  const file = M.media.pack(target)
  assert.deepEqual(
    file.recordings.map((r) => r.id),
    ['deepTap']
  )
  const reopened = M.media.open(file).patch
  const m = M.lookup(reopened, b.sources[0].id)
  M.replace(reopened, m, 'take')
  assert.equal(m.asset.id, 'deepTap')
  M.validate(reopened)
})

test('translating a whole pad preserves shared effect routes parked outside its parts', () => {
  const source = patch('emptyKit')
  const effect = M.insert(source, null, 'filter')
  const mod = M.addMod(source, 'env', 'Dark')
  M.route(source, mod, effect, 'cut', 4)
  M.replace(source, effect, 'drive')
  const p = M.translate.asVoice(source, source.pads[0].id, false).patch
  M.replace(p, M.lookup(p, effect.id), 'filter')
  assert.equal(M.incoming(p, effect.id, 'cut')[0].from, mod.id)
  M.validate(p)
})

test('every factory side can lend all the parts of a key or pad without linking the two patches', () => {
  for (const preset of M.library.values()) {
    const { patch: p, other } = preset.open()
    for (const source of [p, other].filter(Boolean)) {
      const before = M.copy(source)
      for (const pad of source.pads.length ? source.pads : [null]) {
        const target = new M.Session(patch(pad ? 'emptyKit' : 'init'))
        const parts = source.parts.filter((b) => b.pad === (pad?.id || ''))
        const data = M.copyParts(source, parts)
        const trial = target.audition(data)
        assert.equal(target.state.past.length, 0)
        assert.equal(target.group.length, 1)
        target.pasteParts(data)
        assert.deepEqual(target.p, trial.patch)
        assert.equal(target.group.length, 1 + parts.length)
        const file = M.media.pack(target.p)
        assert.deepEqual(M.media.open(file).patch, target.p)
      }
      assert.deepEqual(source, before)
    }
  }
})
