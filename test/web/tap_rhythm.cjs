'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library, math } = require('./setup.cjs')
const { drawingChoice } = require('../../src/editor/model/choices.js')
const { insert, route } = require('../../src/editor/model/compose.js')
const { Session } = require('../../src/editor/model/session.js')
const { copy, lookup } = require('../../src/editor/model/patch.js')
const {
  tapRhythms,
  rhythmLevels,
  recordedTaps,
  roomRhythm,
  strikeRhythms
} = require('../../src/editor/model/tap_rhythm.js')
const { pitchRows } = require('../../src/editor/model/pitch_rows.js')
const { soundingTaps, tapTiming, tapTunes } = require('../../src/editor/model/tap_rows.js')
const { echoClock } = require('../../src/editor/model/timing.js')

const note = (step, v, offset = 0) => ({ step, v, offset })
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + ' vs ' + b)

test('Delay reads the destination pitches of Steps and the intervals of independent bars', () => {
  const p = library.get('beryl').open().patch
  const bars = insert(p, p.parts[0], 'body', { name: 'Chimes', strikeMap: 2, mode: 0 })
  const delay = insert(p, null, 'echo', { tapLevel1: 50, tapTune1: 5 })
  const s = new Session(p)
  const m = s.byId.get(delay.id)
  const row = (name) => pitchRows(s, m).find((r) => r.name === name)?.pitches
  assert.deepEqual(row('Notes'), [0, 7, 12, 14, 19])
  assert.equal(row(delay.name), undefined)
  const keys = row('Chimes')
  assert.equal(keys[0], 0)
  assert.equal(keys[1], 12)
  assert.equal(keys[2], 19.02)
  const notes = tapTunes(soundingTaps(s, m), pitchRows(s, m))
  assert.deepEqual(notes.find((r) => r.name === 'Chimes').steps, [0, 12])
  s.update(s.byId.get(bars.id), 'strikeMap', 0)
  assert.equal(row('Chimes'), undefined)
  const tone = new Session(library.get('slink').open().patch)
  assert.deepEqual(pitchRows(tone), [])
})

test('Tap timing keeps dry and End, includes level modulation and leaves silent taps alone', () => {
  const p = library.get('metro').open().patch
  const echo = insert(p, null, 'echo', {
    tapAt1: 75,
    tapLevel1: 80,
    tapTune1: -5,
    tapAt2: 25,
    tapLevel2: 25,
    tapAt3: 25,
    tapLevel8: 0
  })
  route(p, 'wheel', echo, 'tapLevel3', 60)
  const s = new Session(p)
  const m = s.byId.get(echo.id)
  const row = tapTiming(soundingTaps(s, m))
  const values = row.values(row.move({ swing: 40 }))
  assert.deepEqual(values, { tapAt2: 45, tapAt3: 45 })
  const edit = drawingChoice(s, m, 'Time taps', values)
  const before = copy(s.p)
  const expected = copy(before)
  Object.assign(lookup(expected, m.id), values)
  assert.deepEqual(edit.choice.hear().patch, expected)
  assert.deepEqual(s.p, before)
  edit.choice.commit()
  assert.deepEqual(s.p, expected)
  s.undo()
  assert.deepEqual(s.p, before)
})

test('tuning follows audible arrivals without moving taps, automation or a silent End', () => {
  const p = library.get('metro').open().patch
  const m = insert(p, null, 'echo', {
    tapAt1: 82,
    tapLevel1: 36,
    tapPan1: 23,
    tapAt2: 12,
    tapLevel2: 71,
    tapTune2: 3,
    tapAt3: 44,
    tapTune3: 1,
    tapTune4: -5,
    tapLevel8: 0,
    tapTune8: 7
  })
  route(p, 'wheel', m, 'tapLevel3', 60)
  const s = new Session(p)
  const delay = s.byId.get(m.id)
  const taps = soundingTaps(s, delay)
  assert.deepEqual(
    taps.map((t) => t.key),
    ['tapTune2', 'tapTune3', 'tapTune1']
  )
  const rows = tapTunes(taps, [{ name: 'Bass', pitches: [0, 7] }])
  const { values } = rows[0]
  assert.deepEqual(values, { tapTune1: 0, tapTune2: 0, tapTune3: 7 })
  const before = copy(s.p)
  const { key, choice } = drawingChoice(s, delay, 'Tune', values)
  assert.equal(key, 'tapTune2')
  const heard = choice.hear().patch
  assert.deepEqual(s.p, before)
  const expected = copy(before)
  Object.assign(lookup(expected, m.id), values)
  assert.deepEqual(heard, expected)
  choice.commit()
  assert.deepEqual(s.p, heard)
  s.undo()
  assert.deepEqual(s.p, before)
})

test('a scale finishes at the root on End and short phrases offer distinct rows', () => {
  const taps = [1, 2, 3, 8].map((n, i) => ({ key: 'tapTune' + n, at: (i + 1) * 25 }))
  const triad = tapTunes(taps, []).find((r) => r.name === 'Minor triad')
  assert.deepEqual(triad.steps, [3, 7, 12, 0])
  const short = tapTunes(taps.slice(-2), [])
  assert.equal(new Set(short.map((r) => r.steps.join())).size, short.length)
  assert.deepEqual(tapTunes(taps.slice(-1), []), [])
})

test('Room lends its timing and stereo image to any Delay clock', () => {
  for (const width of [0, 33, 100]) {
    const room = { width, time: 7, position: -36, distance: 76, reflectRight: 155, reflectFloor: 0 }
    const { early, lastReflection } = math.room(room)
    const audible = early.filter((r) => r.left || r.right).sort((a, b) => a.ms - b.ms)
    const values = rhythmLevels(roomRhythm(room))
    const [period, , , taps] = math.echo({ ...values, time: 550, spread: 0, feedback: 0 })
    assert.equal(taps.length, 3 * audible.length)
    for (const [i, ray] of audible.entries()) {
      const [t, l, r] = taps.slice(3 * i, 3 * i + 3)
      near(t / period, ray.ms / lastReflection)
      const side = ((width / 100) * (ray.left - ray.right)) / (ray.left + ray.right)
      assert.ok(Math.abs((l - r) / (l + r) - side) < 1e-5)
    }
  }
})

test('Two walls reaching the listener together make one tap. An empty room offers none', () => {
  const room = { distance: 48, reflectFront: 0, reflectBack: 0, reflectFloor: 0, reflectCeiling: 0 }
  const { points } = roomRhythm(room)
  assert.equal(points.length, 1)
  near(points[0].level, 100)
  near(points[0].pan, 0)
  near(points[0].at, 100)
  assert.equal(roomRhythm({ ...room, distance: 0 }), undefined)
  assert.equal(roomRhythm({ ...room, reflectLeft: 0, reflectRight: 0 }), undefined)
})

test('A hand lends unequal gaps and accents, including simultaneous and inverted hits', () => {
  const points = [
    { at: 0, level: -3 },
    { at: 4, level: 1 },
    { at: 0, level: 4 },
    { at: 7, level: 0 },
    { at: 10, level: 2 }
  ]
  const [roll] = strikeRhythms(points)
  const taps = rhythmLevels(roll)
  near(taps.tapLevel8 / taps.tapLevel1, 5)
  near(taps.tapLevel2 / taps.tapLevel1, 2)
  near(taps.tapAt1, (100 * 4) / 15)
  near(taps.tapAt2, (100 * 10) / 15)
  const [dust] = strikeRhythms(points, 20)
  near(rhythmLevels(dust).tapAt2, 50)
  assert.deepEqual(strikeRhythms(points.filter((p) => !p.at)), [])
})

test('a backward hand keeps pitch on its marks and moves the downbeat to End', () => {
  const hits = [3, 1, 2, 0].map((index, i) => ({ index, at: i * 25, level: 4 - i }))
  const line = { pitches: [0, 7, 3, 10], rule: { first: 1, every: 1 }, follow: true }
  const play = () => strikeRhythms(hits, 100, line)[0]
  assert.deepEqual(
    play().points.map((p) => p.tune),
    [7, 3, 0, 10]
  )
  const taps = rhythmLevels(play(), true)
  near(taps.tapLevel8 / taps.tapLevel1, 4 / 3)
  assert.equal(taps.tapTune8, 10)
  line.follow = false
  assert.deepEqual(
    play().points.map((p) => p.tune),
    [7, 3, 10, 0]
  )
  line.rule = { first: 2, every: 2 }
  assert.deepEqual(
    play().points.map((p) => [p.at, p.tune]),
    [
      [25, 0],
      [75, 7]
    ]
  )
  line.follow = true
  assert.deepEqual(
    play().points.map((p) => p.tune),
    [7, 0]
  )
})

test('a picked roll leaves both rests and a simultaneous accent takes one turn', () => {
  const hits = [0, 4, 4, 8, 12, 16].map((at, i) => ({ at, level: i === 1 ? 2 : 5 }))
  const line = {
    pitches: [0, 2, 5, 7, 9, 12],
    rule: { first: 2, every: 6, hitMask: 0b1011 },
    follow: true
  }
  const play = () => strikeRhythms(hits, undefined, line)[0].points
  assert.deepEqual(
    play().map((p) => [p.at, p.tune]),
    [
      [20, 5],
      [60, 9]
    ]
  )
  line.follow = false
  assert.deepEqual(
    play().map((p) => p.tune),
    [0, 2]
  )
})

test('a Dust phrase keeps pulse numbers through a late start and a sparse mask', () => {
  const hits = Array.from({ length: 159 }, (_, i) => ({ at: i * 10, level: 0.8 }))
  const line = {
    pitches: [0, 2, 5, 7, 9],
    rule: { first: 16, every: 16, hitMask: 1 << 15 },
    follow: true,
    stream: true
  }
  const rows = strikeRhythms(hits, undefined, line)
  assert.equal(rows.length, 1)
  const points = rows[0].points
  assert.deepEqual(
    points.map((p) => p.tune),
    [0, 2, 5, 7, 9, 0, 2]
  )
  near(points[0].at, (100 * 30) / 142)
  near(points.at(-1).at, (100 * 126) / 142)
})

test('Rake spacing leaves both edges alone and splits a long hand before dropping a mark', () => {
  const run = (count) => Array.from({ length: count }, (_, i) => ({ at: i * 5 + 4, level: i + 1 }))
  const [short] = strikeRhythms(run(5), 100)
  near(rhythmLevels(short).tapAt1, 4)
  near(rhythmLevels(short).tapAt5, 24)
  assert.equal(rhythmLevels(short).tapLevel8, 0)
  for (const count of [8, 9, 15, 16]) {
    const phrases = strikeRhythms(run(count), 100)
    let placed = 0
    for (const phrase of phrases) {
      const fields = rhythmLevels(phrase)
      for (const [key, value] of Object.entries(fields)) {
        assert.ok(value >= 0 && value <= 100)
        if (key.startsWith('tapLevel') && value) placed++
      }
    }
    assert.equal(placed, count)
  }
})

test('A rhythm made in another editor stays selected across a rounding difference', () => {
  const p = library.get('latch').open().patch
  const m = insert(p, null, 'echo', { tapLevel8: 60 })
  const s = new Session(p)
  const pick = (tapLevel8) => drawingChoice(s, s.byId.get(m.id), 'Taps', { tapLevel8 })
  assert.ok(pick(60 * (1 + Number.EPSILON)).current)
  assert.ok(!pick(60.0001).current)
})

test('Beat and odd Bar cuts follow the clock, long cuts halve and free lengths stay free', () => {
  assert.deepEqual(echoClock(60000 / 127, 127), { time: 500, sync: 1 })
  assert.deepEqual(echoClock(210000 / 130, 130), { time: 1750, sync: 1 })
  assert.deepEqual(echoClock(3000, 80), { time: 1000, sync: 1 })
  assert.deepEqual(echoClock(498, 120), { time: 498, sync: 0 })
  assert.deepEqual(echoClock(5272, 120), { time: 1318, sync: 0 })
})

test('Strong accents keep their original places and an attack across the cut rings once', () => {
  const hits = Array.from({ length: 10 }, (_, i) => ({ at: i * 100, level: i / 10 + 0.1 }))
  hits.push({ at: 998, level: 1 })
  const taps = recordedTaps({ hits, time: 1000 })
  assert.equal(taps.tapAt1, 30)
  assert.equal(taps.tapAt7, 90)
  near(taps.tapLevel7, taps.tapLevel8)
  assert.ok(taps.tapLevel1 < taps.tapLevel7)
})

test('One trip fits the written bar, including the swing of an odd-length pickup', () => {
  const seq = {
    bpm: 157,
    steps: 19,
    swing: 14,
    meter: [
      { groups: [3, 2, 2], unit: 16 },
      { groups: [3, 3], unit: 8 }
    ],
    events: [note(0, 100), note(4, 90), note(7, 60, -20), note(10, 90), note(10, 120, 12)]
  }
  const [a, b] = tapRhythms({ pads: [], seq })
  assert.deepEqual([a.meter, b.meter], ['7/16', '6/8'])
  const first = rhythmLevels(a.phrases[0])
  near(first.tapAt1, (100 * 4) / 7)
  near(first.tapLevel1 / first.tapLevel8, 0.9)
  const second = rhythmLevels(b.phrases[0])
  near(second.tapAt1, 26)
  near(second.tapAt2, 99.5)
  near(second.tapLevel1, second.tapLevel2 * 2)
  near(Math.hypot(second.tapLevel1, second.tapLevel2), 100)
  assert.equal(second.tapLevel8, 0)
})

test('a pitched drum lends its own intervals without playing the other pads as notes', () => {
  const p = library.get('metro').open().patch
  const [tom, hat] = p.pads
  const hit = (pad, step, pitch) => ({ ...note(step, 100), key: pad.key, pad: pad.id, pitch })
  p.seq.events = [hit(tom, 0, -3), hit(hat, 1, 0), hit(tom, 3, 4), hit(tom, 7, -8), hit(hat, 8, 0)]
  const [{ phrases }] = tapRhythms(p)
  const melody = rhythmLevels(phrases[0], true)
  assert.deepEqual([melody.tapTune1, melody.tapTune2, melody.tapTune8], [7, -5, 0])
  assert.equal(rhythmLevels(phrases[0]).tapTune1, 0)
  assert.ok(phrases[1].points.every((p) => p.tune === 0))
})

test('Melody tunes from the first accent before wrapping the downbeat to End', () => {
  const seq = {
    bpm: 125,
    steps: 16,
    swing: 0,
    events: [
      { ...note(4, 91), key: 67 },
      { ...note(0, 76), key: 64 },
      { ...note(12, 70), key: 31 },
      { ...note(0, 97), key: 60 },
      { ...note(8, 80), key: 86 }
    ]
  }
  const [
    {
      phrases: [phrase]
    }
  ] = tapRhythms({ seq, pads: [] })
  const melody = rhythmLevels(phrase, true)
  const rhythm = rhythmLevels(phrase)
  assert.deepEqual(
    [melody.tapTune1, melody.tapTune2, melody.tapTune3, melody.tapTune8],
    [7, 14, -17, 0]
  )
  for (const [key, value] of Object.entries(melody)) {
    assert.equal(rhythm[key], key.startsWith('tapTune') ? 0 : value)
  }
  const p = library.get('knock').open().patch
  const s = new Session(p)
  const m = s.p.bus.find((n) => n.kind === 'echo')
  const edit = drawingChoice(s, m, 'Melody', melody)
  assert.equal(edit.key, 'tapTune1')
  const heard = edit.choice.hear().patch
  assert.equal(m.tapTune1, 0)
  assert.equal(edit.choice.commit().tapTune1, 7)
  assert.deepEqual(s.p, heard)
  s.undo()
  assert.equal(s.byId.get(m.id).tapTune1, 0)
})

test('A continuous roll offers every strike, without empty choices or lost upbeats', () => {
  const seq = {
    bpm: 170,
    steps: 32,
    swing: 0,
    meter: [{ groups: [4, 4], unit: 4 }],
    events: Array.from({ length: 16 }, (_, i) => note(16 + i, 100))
  }
  const [{ phrases }] = tapRhythms({ pads: [], seq })
  assert.deepEqual(
    phrases.map((p) => [p.first, p.end, p.points.length]),
    [
      [16, 24, 8],
      [24, 32, 8]
    ]
  )
  const taps = rhythmLevels(phrases[1])
  near(taps.tapAt1, 12.5)
  near(taps.tapAt7, 87.5)
  near(taps.tapLevel8, taps.tapLevel7)
})

test('Choosing Rim as a delay rhythm changes only the audible positions and levels', () => {
  const p = library.get('metro').open().patch
  const m = insert(p, null, 'echo', { sync: 1, time: 1000, tapPan1: -62, tapLevel7: 40 })
  route(p, 'wheel', m, 'tapPan1', 62)
  const s = new Session(p)
  const before = copy(s.p)
  const rim = tapRhythms(p)[0].phrases.find((r) => r.name === 'Rim')
  const choose = () => drawingChoice(s, s.byId.get(m.id), 'Rim', rhythmLevels(rim))
  const { key, choice } = choose()
  assert.equal(key, 'tapLevel1')
  const heard = choice.hear().patch
  assert.deepEqual(s.p, before)
  const applied = choice.commit()
  assert.deepEqual(s.p, heard)
  assert.ok(choose().current)
  near(applied.tapAt1, 19.5)
  near(applied.tapAt2, 57)
  assert.equal(applied.tapLevel7, 0)
  assert.equal(applied.tapLevel8, 0)
  const expected = copy(before)
  Object.assign(lookup(expected, m.id), rhythmLevels(rim))
  assert.deepEqual(s.p, expected)
  s.undo()
  assert.deepEqual(s.p, before)
})
