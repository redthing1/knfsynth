'use strict'
const { insert } = require('../../src/editor/model/chain.js')
const assert = require('node:assert/strict')
const test = require('node:test')
const { engine, math } = require('./setup.cjs')
const { build } = require('../../src/editor/model/create.js')
const { listenSettings } = require('../../src/editor/model/choices.js')
const { Session } = require('../../src/editor/model/session.js')
const { bar, accents, meterOf, setMeter, toggleGroup } = require('../../src/editor/model/meter.js')
const { contour } = require('../../src/editor/model/contour.js')
const { timeChoices, scaledTime, beatUnits } = require('../../src/editor/model/timing.js')
const {
  addPart,
  addSource,
  route,
  addMod,
  addPad,
  doublePattern,
  addEvent
} = require('../../src/editor/model/compose.js')
const { media } = require('../../src/editor/model/material.js')
const { defs, limits } = require('../../src/knf/patch/catalog.js')

const rate = 48000
function playback(patch) {
  const { message, render, info } = engine(rate)
  message({ type: 'program', patch, restart: true })
  return {
    message,
    info,
    sync: (bpm, increment = 0, playing = true) =>
      message({ type: 'transport', bpm, increment, playing }),
    play: () => message({ type: 'on', id: 'a', key: 60, v: 110 }),
    loop: (play) => message({ type: 'loop', play }),
    run(frames) {
      const left = new Float32Array(frames)
      const right = new Float32Array(frames)
      render(left, right)
      return [left, right]
    }
  }
}

function swell() {
  const p = build('Undulation')
  const lift = addMod(p, 'contour', 'Rise', { sync: 1, mode: 0, time: 500, r: 320 })
  lift.line = {
    held: [
      { at: 0, level: 0 },
      { at: 1, level: 1 }
    ],
    loop: 0,
    release: [{ at: 1, level: 0 }]
  }
  const part = addPart(p, 'osc', 'Pipe', '', { shape: 0 }, { s: 100, r: 900 })
  route(p, lift, part.sources[0], 'pitch', 12)
  return { p, lift, part }
}

function close(a, b) {
  assert.ok(Math.abs(a - b) < 1e-9, String(a) + ' vs ' + b)
}

test('a drawn rise integrates tempo, ignores song seeks and leaves its exit in milliseconds', () => {
  const { p, lift } = swell()
  const sound = playback(p)
  sound.sync(72, 48 / 11999)
  sound.play()
  sound.run(121)
  sound.run(12000 - 121)
  close(sound.info().beats, 0.4)
  // the last 64-sample control interval is centred on sample 12000.
  close(sound.info().x[lift.id], 0.4)
  sound.message({ type: 'transport', bpm: 90, beat: -2, playing: true })
  sound.run(9600)
  close(sound.info().beats, 0.7)
  close(sound.info().x[lift.id], 0.7)
  sound.message({ type: 'off', id: 'a' })
  sound.sync(154)
  sound.run(3840 + 32)
  close(sound.info().beats, 0.7)
  close(sound.info().x[lift.id], 0.7 * (1 - 3872 / 48 / 320))
})

test('one contour keeps the beat of each delayed, stretched or key-up layer', () => {
  const { p, lift, part } = swell()
  lift.clock = 1
  const add = (name, amp) => {
    const b = addPart(p, 'osc', name, '', { shape: 0 }, { s: 100, r: 900, ...amp })
    route(p, lift, b.sources[0], 'pitch', 12)
    return b
  }
  const wait = add('Answer', { wait: 40.25, duration: 150, length: 200 })
  const release = add('Return', { wait: 16, gate: 1, length: 500 })
  const sound = playback(p)
  sound.sync(120)
  sound.play()
  sound.run(777)
  sound.run(6480 - 777)
  sound.sync(60)
  sound.run(5520)
  const check = (b, beat, at = beat) => {
    const { timing, controls } = sound.info()
    close(timing[b.id].beats, beat)
    close(controls[b.sources[0].id][1], at * 12)
  }
  check(part, 0.385)
  check(wait, ((135 - 40.25) * 2 + 115) / 1500)
  sound.message({ type: 'off', id: 'a' })
  sound.sync(90)
  sound.run(4800 + 32)
  check(release, (100 + 32 / 48 - 16) * 0.0015)
  const held = ((135 - 40.25) * 2 + 115 + (340.25 - 250) * 1.5) / 1500
  check(wait, held, held * (1 - (100 + 32 / 48 - 90.25) / (1.5 * 320)))
})

test('a note grid guides close edits without quantizing the rest of the drawing', () => {
  const { lift } = swell()
  const note = (name) => beatUnits.parse(name)
  lift.time = note('1/1')
  assert.equal(contour.grid(lift), 1 / 16)
  assert.equal(contour.snap(lift, 0.26, 208), 0.25)
  assert.equal(contour.snap(lift, 0.27, 208), 0.27)
  lift.time = note('1/1T')
  close(contour.grid(lift), 1 / 8)
  lift.time = note('1/2.')
  assert.equal(contour.grid(lift), 1 / 12)
  lift.sync = 0
  assert.equal(contour.grid(lift), 0)
  assert.equal(contour.snap(lift, 0.26, 208), 0.26)
})

test('retiming a complete loop preserves its entry, direction and all earlier times', () => {
  for (const mode of [1, 2]) {
    const { lift } = swell()
    lift.mode = mode
    lift.time = beatUnits.parse('1/1')
    lift.line.held.splice(
      1,
      0,
      { at: 0.125, level: 1 },
      { at: 0.25, level: 0.5 },
      { at: 0.625, level: 0 }
    )
    lift.line.loop = 2
    const desired = beatUnits.parse('1/8.')
    const { time, points } = contour.retime(lift, desired)
    const held = points.map((at, i) => ({ ...lift.line.held[i], at }))
    const next = { ...lift, time, line: { ...lift.line, held } }
    close(contour.loopLength(next), desired)
    close(contour.loopStart(next), 500)
    close(next.time, 500 + desired / (mode === 1 ? 2 : 1))
    close(held[1].at * time, 250)
    close(held[3].at * time, (500 + time) / 2)
    assert.equal(held.at(-1).at, 1)
    assert.equal(contour.retime(lift, 0), undefined)
    assert.equal(contour.retime(lift, 90000), undefined)
  }
})

test('the timeline scales travel with tempo and keeps the exit in milliseconds', () => {
  const { p, lift } = swell()
  const scale = scaledTime(new Session(p), lift, 'time', 60)
  math.traceContour(
    lift,
    (level) => {
      close(level(250, 750), 0.25)
      close(level(750, 750), 0.75)
      close(level(910, 750), 0.375)
      close(level(1070, 750), 0)
    },
    scale
  )
})

test('a held spectrum and noise field integrate the same beats through a ramp and a jump', () => {
  const p = build('Swell')
  const settings = { sync: 1, clock: 1, time: 375 }
  const b = addPart(p, 'bank', 'Bloom', '', settings)
  const field = addSource(p, b, 'field', settings)
  const free = addSource(p, b, 'field', { ...settings, sync: 0 })

  const sound = playback(p)
  sound.sync(72, 48 / (rate / 4 - 1))
  sound.play()
  const check = (beats, seconds) => {
    const { cursor } = sound.info()
    const position = (beats / 0.75) % 1
    for (const source of [b.sources[0], field])
      assert.ok(Math.abs(cursor[source.id] - position) < 1e-9, cursor[source.id])
    assert.ok(Math.abs(cursor[free.id] - ((seconds / 0.375) % 1)) < 1e-9)
  }
  // first segment averages 96 bpm. the host can cut across any control block.
  sound.run(491)
  sound.run(rate / 4 - 491)
  check(0.4, 0.25)
  sound.sync(90)
  sound.run(rate / 3)
  check(0.9, 0.25 + 1 / 3)
  assert.equal(sound.info().hostBpm, 90)
})

test('a grouped seven stays in time across duplication, save and wrap', () => {
  const p = build('Seven')
  addPart(p)
  p.seq.bpm = 120
  setMeter(p.seq, [bar(7, 8)], 1)
  assert.deepEqual(p.seq.meter[0].groups, [2, 2, 3])
  addEvent(p, 13)
  doublePattern(p)
  const saved = media.open(media.pack(p)).patch
  assert.equal(saved.seq.steps, 28)
  assert.deepEqual(saved.seq.meter, p.seq.meter)
  const sound = playback(saved)
  sound.loop(true)
  sound.run(27 * (rate / 8) + 1)
  assert.equal(sound.info().step, 27)
  assert.equal(sound.info().count, 1)
  sound.run(rate / 8)
  assert.equal(sound.info().step, 0)
})

test('regrouping bars is undoable independently of the sound and clock', () => {
  const p = build('Turn')
  addPart(p)
  const s = new Session(p)
  const original = meterOf(s.p.seq)
  const seven = bar(7, 8)
  toggleGroup(seven, 2)
  toggleGroup(seven, 4)
  toggleGroup(seven, 3)
  toggleGroup(seven, 5)
  assert.deepEqual(seven.groups, [3, 2, 2])
  s.arrange('Meter', ({ seq }) => setMeter(seq, [seven, bar(9, 8)], 1))
  const marks = () => accents(s.p.seq).flatMap((m, i) => (m ? [i] : []))
  assert.deepEqual(marks(), [0, 6, 10, 14, 20, 26])
  s.arrange('Regroup', ({ seq }) => toggleGroup(seq.meter[0], 1))
  assert.deepEqual(marks(), [0, 2, 6, 10, 14, 20, 26])
  s.undo()
  assert.deepEqual(marks(), [0, 6, 10, 14, 20, 26])
  s.undo()
  assert.deepEqual(meterOf(s.p.seq), original)
  assert.equal(s.p.seq.steps, 16)
  s.undo(true)
  assert.equal(s.p.seq.steps, 32)
})

test('a meter must fill the pattern with complete groups', () => {
  const p = build('Meter')
  addPart(p)
  for (const meter of [[], [bar(7, 8)], [{ unit: 3, groups: [3] }], [{ unit: 8, groups: [0] }]]) {
    p.seq.meter = meter
    assert.throws(() => media.pack(p), /meter/)
  }
})

test('the last strike of a long loop survives a save and sounds just before wrap', () => {
  const p = build('Last step')
  addPart(p)
  const steps = limits.patternSteps
  Object.assign(p.seq, { steps, bpm: 120, swing: 0 })
  addEvent(p, steps - 1)
  const sound = playback(media.open(media.pack(p)).patch)
  sound.loop(true)
  const step = rate / 8
  sound.run((steps - 1) * step)
  assert.equal(sound.info().count, 0)
  sound.run(64)
  assert.equal(sound.info().count, 1)
  assert.equal(sound.info().step, steps - 1)
  sound.run(step)
  assert.equal(sound.info().step, 0)
})

test('a stopped host sets the tempo for both live notes and the preview', () => {
  const p = build('Pace')
  p.seq.bpm = 90
  const b = addPart(p, 'field', 'Air', '', { clock: 1, sync: 1, time: 500 })
  const sound = playback(p)
  sound.sync(108, 0, false)
  sound.play()
  const pos = () => sound.info().cursor[b.sources[0].id]
  sound.run(rate / 5)
  assert.ok(Math.abs(pos() - 0.36) < 1e-9)
  sound.loop(true)
  sound.run(rate / 5)
  assert.equal(sound.info().hostBpm, 108)
  assert.ok(Math.abs(pos() - 0.72) < 1e-9)
  sound.loop(false)
  assert.equal(sound.info().hostBpm, 108)
})

test('a macro stretches a synced one-shot before part duration. loops keep the pulse', () => {
  const p = build('Stretch')
  const b = addPart(p, 'field', 'Air', '', { sync: 1, time: 250 }, { duration: 150 })
  const loop = addSource(p, b, 'bank', { sync: 1, time: 375, clock: 1 })
  const stretch = addMod(p, 'macro', 'Stretch', { value: 50 })
  route(p, stretch, b.sources[0], 'time', 250)
  const sound = playback(p)
  sound.sync(90)
  sound.play()
  sound.run(rate / 4)
  const { cursor } = sound.info()
  assert.ok(Math.abs(cursor[loop.id] - 0.5) < 1e-9)
  assert.ok(Math.abs(cursor[b.sources[0].id] - 1 / 3) < 1e-9)
})

test('the echo ruler predicts both arrivals, even at the end of delay memory', () => {
  const p = build('Taps')
  addPart(p, 'osc', 'Strike', '', {}, { a: 1, d: 30, s: 0 })
  const delay = insert(p, null, 'echo', { mix: 100 })
  for (const [bpm, time, sync, spread, l, r] of [
    [90, 375, 1, 100, 0.5, 0.8],
    [90, 375, 0, 0, 0.375, 0.375],
    [60, 750, 1, 100, 1.5, 2],
    [32, 1000, 1, -100, 2, 1.5]
  ]) {
    Object.assign(delay, { time, sync, spread, level: 0, feedback: 0 })
    const sound = playback(p)
    sound.sync(bpm)
    sound.play()
    const audio = sound.run(Math.round((Math.max(l, r) + 0.06) * rate))
    const plot = math.echo(delay, bpm)
    for (const [side, delay] of [l, r].entries()) {
      const at = Math.round(delay * rate)
      assert.ok(Math.abs(plot[side] - delay) < 1e-10)
      assert.ok(audio[side].subarray(rate / 10, at - 1).every((v) => v === 0))
      assert.ok(audio[side].subarray(at, at + 480).some((v) => Math.abs(v) > 0.00001))
    }
  }
})

test('a synced echo follows a tempo ramp independently of the host buffer size', () => {
  const patch = build('Echo')
  addPart(patch, 'osc', 'Pluck', '', { shape: 2 }, { a: 1, d: 150, s: 0 })
  insert(patch, null, 'echo', { time: 125, sync: 1, mix: 100, feedback: 23 })

  function play(size, increment) {
    const sound = playback(patch)
    const samples = new Float32Array(24000)
    sound.sync(108, increment)
    sound.play()
    for (let at = 0; at < samples.length; at += size) {
      const frames = Math.min(size, samples.length - at)
      samples.set(sound.run(frames)[0], at)
    }
    return samples
  }

  const reference = play(128, 0.0005)
  const split = play(113, 0.0005)
  const steady = play(128, 0)
  assert.ok(reference.some((v, i) => Math.abs(v - steady[i]) > 0.01))
  assert.ok(reference.every((v, i) => Math.abs(v - split[i]) < 1e-6))
})

test('a split buffer cannot retarget a moving cutoff inside one beat LFO sample', () => {
  const patch = build('Sweep')
  patch.seq.bpm = 113
  const part = addPart(patch, 'noise', 'Air', '', { tone: 16300 })
  const filter = insert(patch, part, 'filter', { cut: 8370, q: 25, type: 1 })
  const lfo = addMod(patch, 'lfo', 'Sway', { clock: 3, division: 1, phase: 62 })
  route(patch, lfo, filter, 'cut', 12)

  function sweep(size, host) {
    const sound = playback(patch)
    const samples = new Float32Array(18000)
    sound.play()
    for (let at = 0; at < samples.length; at += size) {
      if (host) sound.sync(113)
      const frames = Math.min(size, samples.length - at)
      samples.set(sound.run(frames)[0], at)
    }
    return samples
  }

  for (const host of [false, true]) {
    const reference = sweep(18000, host)
    const split = sweep(127, host)
    assert.ok(reference.some((value) => Math.abs(value) > 0.01))
    assert.ok(reference.every((value, i) => Math.abs(value - split[i]) < 1e-6))
  }
})

test('beat LFO reads dotted and triplet periods without renumbering old patches', () => {
  const p = build('Tremolo')
  p.seq.bpm = 90
  const lfo = addMod(p, 'lfo', 'Wander', { clock: 3 })
  const labels = defs.lfo.division.options
  assert.equal(labels[2], '1/4')
  for (const [division, beats] of [
    [0, 0.25],
    [6, 16],
    [labels.indexOf('1/8.'), 0.75],
    [labels.indexOf('1/8T'), 1 / 3]
  ]) {
    lfo.division = division
    assert.ok(Math.abs(math.duration(p, lfo) - (beats * 60) / 90) < 1e-10)
  }
})

test('changing time units, undo and signed travel modulation all use the chosen clock', () => {
  const patch = build('Curve')
  const layer = addPart(patch, 'bank', 'Ring', '', { time: 250 })
  route(patch, 'pressure', layer.sources[0], 'time', -125)
  const changes = []
  const s = new Session(patch, (type, details) => {
    if (type === 'structure') changes.push(details.edits)
  })
  const ring = () => s.p.parts[0].sources[0]
  const choose = (name, bpm) => {
    const { choices, apply } = timeChoices(s, ring(), bpm)
    apply(choices.findIndex((c) => c.name === name))
  }
  assert.equal(s.param(ring(), 'time').format(), '250 ms')
  choose('Beats', 90)
  assert.equal(changes.length, 1)
  assert.deepEqual(changes[0].map((c) => c.key).sort(), ['sync', 'time'])
  assert.equal(s.param(ring(), 'time').format(), '1/16.')
  assert.ok(Math.abs(scaledTime(s, ring(), 'time', 90) * ring().time - 250) < 1e-9)
  assert.equal(s.param(s.p.links[0], 'amount').format(), '−1/16')
  assert.ok(Math.abs(s.param(s.p.links[0], 'amount').parse('−1/8t') + 500 / 3) < 1e-9)
  const duration = s.param(ring(), 'time')
  assert.equal(duration.parse('1/8.'), 375)
  assert.equal(duration.parse('0,7 beats'), 350)
  assert.ok(Number.isNaN(duration.parse('1/0')))
  assert.equal(duration.format(duration.neighbour(1)), '1/8')
  assert.equal(duration.format(duration.neighbour(-1)), '1/8T')
  assert.equal(s.param(s.p.links[0], 'amount').stops, undefined)
  choose('1/8.', 90)
  choose('Milliseconds', 100)
  assert.equal(s.param(ring(), 'time').format(), '450 ms')
  assert.equal(s.param(ring(), 'time').stops, undefined)
  s.undo()
  assert.equal(s.param(ring(), 'time').format(), '1/8.')
  s.undo()
  s.undo()
  assert.deepEqual(s.p, patch)
})

test('A synced stream and sweep sound like their free rates at the playing tempo', () => {
  const make = (sync, bpm) => {
    const p = build('Clock')
    const scale = sync ? 1 : bpm / 120
    addPart(p, 'dust', 'Rain', '', { sync, rate: 16 * scale, scatter: 0 })
    insert(p, null, 'chorus', { sync, rate: 2 * scale, depth: 2.2, mix: 72 })
    const player = playback(p)
    player.sync(bpm)
    player.play()
    return player.run(24000)
  }
  for (const bpm of [60, 90, 168]) assert.deepEqual(make(1, bpm), make(0, bpm))
})

test('Changing Rate units preserves speed, musical stops and signed modulation', () => {
  const p = build('Snow')
  const [dust] = addPart(p, 'dust', 'Rain', '', { rate: 6 }).sources
  insert(p, null, 'chorus', { rate: 1, time: 8 })
  route(p, 'wheel', dust, 'rate', -3)
  const s = new Session(p)
  const source = () => s.p.parts[0].sources[0]
  const set = (node, name) => {
    const { choices, apply } = timeChoices(s, node, 90)
    const i = choices.findIndex((o) => o.name === name)
    assert.ok(i >= 0, name)
    apply(i)
  }
  set(source(), 'Beats')
  const rate = s.param(source(), 'rate')
  assert.equal(rate.format(), '1/16')
  close(rate.value * scaledTime(s, source(), 'rate', 90), 6)
  assert.equal(rate.format(rate.neighbour(1)), '1/32.')
  assert.equal(rate.format(rate.neighbour(-1)), '1/8T')
  assert.equal(rate.parse('1/16T'), 12)
  assert.ok(Number.isNaN(rate.parse('0')))
  const depth = s.param(s.p.links[0], 'amount')
  assert.equal(depth.format(), '−1.5 /beat')
  assert.equal(depth.parse('−1.5 /beat'), -3)
  set(source(), '1/64')
  assert.equal(s.param(source(), 'rate').format(), '1/64')
  set(source(), 'Hertz')
  assert.equal(s.param(source(), 'rate').format(), '24 Hz')
  s.undo()
  assert.equal(s.param(source(), 'rate').format(), '1/64')

  const chorus = s.p.bus[0]
  set(chorus, '1/2')
  assert.equal(s.param(chorus, 'rate').format(), '1/2')
  assert.equal(s.param(chorus, 'time').format(), '8 ms')
  assert.equal(scaledTime(s, chorus, 'time', 90), 1)
})

test('bar lengths guide a synced control through meter changes without retiming it', () => {
  const patch = build('Five')
  addPart(patch)
  insert(patch, null, 'echo', { sync: 1, time: 1000 })
  const s = new Session(patch)
  const time = s.param(s.p.bus[0], 'time')
  const menu = () => timeChoices(s, s.p.bus[0], 83)
  assert.equal(time.parse('5/8'), 1250)
  assert.equal(beatUnits.format(beatUnits.parse('−7/8')), '−7/8')
  assert.equal(time.neighbour(1), time.clamp(4000 / 3))
  s.arrange('Mixed', ({ seq }) => setMeter(seq, [bar(5, 4), bar(7, 8), bar(5, 4)], 1))
  assert.equal(time.neighbour(1), 1250)
  const { choices, apply } = menu()
  const names = choices.map((item) => item.name)
  assert.equal(names.filter((n) => n === '5/8').length, 1)
  assert.ok(names.includes('7/8') && names.includes('7/16'))
  assert.ok(!names.includes('5/4'))
  apply(names.indexOf('5/8'))
  assert.equal(menu().selected, names.indexOf('5/8'))
  s.undo()
  s.undo()
  assert.equal(s.param(s.p.bus[0], 'time').value, 1000)
  assert.ok(!menu().choices.some((c) => c.name === '5/8'))
})

test('a beat division can belong to a single stroke, with no change to its partner', () => {
  const patch = build('Hits', 'Drum')
  const pad = addPad(patch, 'Knock', 42)
  addPart(patch, 'field', 'Tail', pad.id, { time: 70 })
  const s = new Session(patch)
  s.select(pad.id, 'B')
  const air = s.group[0].sources[0]
  const { choices, settings, apply } = timeChoices(s, air, 100)
  const triplet = choices.findIndex((c) => c.name === '1/8T')
  const trial = listenSettings(s, air, settings(triplet))
  assert.deepEqual(s.p.local, {})
  assert.equal(trial.scope, 'B')
  apply(triplet)
  assert.deepEqual(s.p, trial.patch)
  assert.equal(s.param(air, 'time').format(), '1/8T')
  assert.equal(s.val(air, 'sync'), 1)
  s.select(pad.id, 'A')
  assert.equal(s.param(air, 'time').format(), '70 ms')
  assert.equal(s.val(air, 'sync'), 0)
  s.undo()
  assert.deepEqual(s.p.local, {})
})

test('the menu and arrow keys step by length while saved divisions keep their values', () => {
  const patch = build('Sweep')
  addPart(patch)
  addMod(patch, 'lfo', 'Beat', { clock: 3, division: 2 })
  const s = new Session(patch)
  const param = s.param(s.p.mods[0], 'division')
  assert.equal(param.format(), '1/4')
  param.nudge(-1)
  assert.equal(param.format(), '1/8.')
  param.nudge(1)
  assert.equal(param.value, 2)
})
