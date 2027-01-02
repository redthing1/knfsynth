// Parameter ranges, units and modulation domains are shared by every editor.
// "span" is a route's full excursion in native units, or semitones for logPitch.
const number = (name, initial, min, max, unit = '', span = 0, opts = {}) => ({
  name,
  initial,
  min,
  max,
  unit,
  span,
  ...opts
})
const range = (name, initial = 0) => number(name, initial, 0, 100, '%', 100, { digits: 1 })
const balance = (name, initial, hint) => ({
  ...range(name, initial),
  crossfade: true,
  detents: [50],
  hint
})
const percent = (name, initial = 0) => number(name, initial, -100, 100, '%', 100, { digits: 1 })
const db = (name, initial = 0, min = -60, max = 12) =>
  number(name, initial, min, max, 'dB', 36, { digits: 1 })
const choice = (name, options, initial = 0) => ({
  name,
  options,
  initial,
  min: 0,
  max: options.length - 1,
  step: 1
})
const flag = (name, initial = 1) => number(name, initial, 0, 1, '', 0, { step: 1 })
const option = (name) => ({ ...flag(name, 0), format: (value) => (value ? 'On' : 'Off') })
const reverse = option('Reverse')
const ms = (name, initial, max, span = Math.min(max, 2000)) =>
  number(name, initial, 0, max, 'ms', span, { digits: 1, centerScale: 2 })
const time = (name, initial, max = 6000, min = 0.1) =>
  number(name, initial, min, max, 'ms', 2000, { digits: 1, log: true })
const hz = (name, initial, min = 20, max = 20000) =>
  number(name, initial, min, max, 'Hz', 72, { log: true, logPitch: true, digits: 1 })
const toggle = flag('Power')
const pitch = number('Tune', 0, -48, 48, 'st', 48, { step: 1 })
// Stops guide the hand. Only a step restricts values in the instrument.
const transpose = (name, limit, digits = 2) =>
  number(name, 0, -limit, limit, 'st', limit, {
    digits,
    stops: Array.from({ length: limit * 2 + 1 }, (_, i) => i - limit)
  })

export const syncControls = {
  window: { ...range('Window'), hint: 'Fade the edges of each sync cycle' },
  every: number('Clock division', 1, 1, 8, '', 7, {
    step: 1,
    hint: 'Clock turns per reset · Changes at the next reset'
  })
}

// the array order is part of the patch format. amounts are stored as percentages.
const audioLinks = [
  { id: 'phase', name: 'Phase mod', short: 'PM', samples: true, range: 0.89, unit: 'cycles' },
  { id: 'frequency', name: 'Linear FM', short: 'FM', samples: true, range: 1650, unit: 'Hz' },
  { id: 'sync', name: 'Hard sync', short: 'Sync', clock: true },
  { id: 'ring', name: 'Ring mod', short: 'Ring', samples: true },
  { id: 'indexed', name: 'Indexed FM', short: 'FM×', range: 8, unit: '×' },
  {
    id: 'pull',
    name: 'Soft sync',
    short: 'Pull',
    clock: true,
    range: 1 / (2 * Math.PI),
    unit: 'cycles'
  }
]

// a missing tap follows the end. a pinned final stage stays put on append.
export function modStop(source, tap) {
  if (tap === undefined) return -1
  if (tap === '') return 0
  const index = source.modFx?.findIndex((fx) => fx.id === tap) ?? -1
  if (index < 0) throw Error('Choose a processor on this modulation path')
  return index + 1
}

const stackControls = {
  unison: number('Voices', 1, 1, 16, '', 0, { step: 1 }),
  detune: number('Detune', 9, 0, 100, 'ct', 100, {
    digits: 1,
    hint: 'Pitch spread per side'
  }),
  scatter: { ...range('Scatter', 56), hint: 'Vary starting phase' },
  stereo: range('Stereo', 72),
  spacing: {
    ...percent('Spacing'),
    hint: 'Spread the inner voices'
  },
  wander: number('Wander', 0, 0, 30, 'ct', 30, {
    digits: 2,
    hint: 'Pitch drift per voice'
  }),
  wanderRate: number('Rate', 0.72, 0.04, 8, 'Hz', 4, {
    digits: 2,
    log: true,
    hint: 'Drift speed'
  }),
  weight: { ...percent('Weight'), hint: 'Balance inner and outer voices' }
}
const warpControls = {
  warpBends: number('Bends', 1, 1, 16, '×', 8, {
    digits: 2,
    stops: Array.from({ length: 16 }, (_, i) => i + 1),
    hint: 'Bends per cycle'
  }),
  warpFocus: { ...range('Focus'), hint: 'Bend position' }
}
const pullControls = {
  pullPoint: { ...range('Point', 50), hint: 'Original position in the wave' },
  pull: { ...percent('Pull'), hint: 'Move the point earlier or later' },
  pullSpan: number('Span', 80, 20, 100, '%', 80, { digits: 1, hint: 'Width of the moving region' })
}
const peakControls = {
  peakRatio: number('Harmonic', 3, 0.25, 64, '×', 12, {
    log: true,
    digits: 2,
    stops: [0.25, 0.5, ...Array.from({ length: 64 }, (_, i) => i + 1)],
    hint: 'Peak relative to pitch'
  }),
  peakGain: { ...db('Peak', 0, -36, 18), hint: 'Gain before output' },
  peakWidth: number('Width', 0.5, 0.125, 16, '×', 4, {
    log: true,
    digits: 3,
    hint: 'Bandwidth in harmonics'
  })
}
const waveStops = ['Sine', 'Triangle', 'Saw', 'Pulse', 'Fold']
const ladderStops = ['Band', '12 dB', '18 dB', '24 dB', 'Dip']

function blendStops(name, initial, names, first = 0) {
  const span = names.length - 1
  function label(value, compact = false) {
    const i = Math.floor(value) - first
    const amount = Math.round((value - first - i) * 100)
    if (!amount) return names[i]
    if (amount === 100) return names[i + 1]
    const blend = names[i + 1] + ' ' + amount + '%'
    return compact ? blend : names[i] + ' → ' + blend
  }
  return number(name, initial, first, first + span, '', span, {
    digits: 2,
    labels: names,
    detents: names.map((_, i) => first + i),
    format: label,
    compact: (v) => label(v, true),
    parse(text) {
      const value = text.trim().toLowerCase().replace(',', '.')
      if (!value) return NaN
      const blend = /^(?:(.+) → )?(.+) (\d+(?:\.\d+)?)%$/.exec(value)
      const stop = blend?.[2] ?? value
      const i = names.findIndex((n) => n.toLowerCase() === stop || n === stop + ' dB')
      if (!blend) return i < 0 ? Number(value) : first + i
      const amount = Number(blend[3])
      if (i <= 0 || amount > 100) return NaN
      if (blend[1] && blend[1] !== names[i - 1].toLowerCase()) return NaN
      return first + i - 1 + amount / 100
    }
  })
}
const waveShape = blendStops('Wave', 2, waveStops)

const waveSpread = {
  waveSpan: number('Wave span', 0, -waveShape.max, waveShape.max, '', waveShape.max, {
    digits: 2,
    detents: Array.from({ length: 2 * waveShape.max + 1 }, (_, i) => i - waveShape.max),
    hint: 'Wave steps from the centre to each outer voice'
  }),
  warpSpan: { ...percent('Warp span'), hint: 'Warp change from the centre to each outer voice' }
}

const tableModes = {
  linear: 'Crossfade',
  step: 'Step',
  spectral: 'Spectral',
  aligned: 'Zero phase'
}
const lfoShapes = {
  sine: 'Sine', triangle: 'Triangle', ramp: 'Ramp', square: 'Square', random: 'Random', drift: 'Drift'
}
const lfoClocks = {
  free: 'Free', restart: 'Restart', strike: 'At strike', beat: 'Beat', song: 'Song', voice: 'Voice'
}

const variationModes = { cycle: 'Cycle', held: 'Held', key: 'Key', rotate: 'Rotate' }
const chordNotes = { all: 'All notes', lowest: 'Lowest', inner: 'Inner', highest: 'Highest' }
const keyRoles = Object.fromEntries(Object.keys(chordNotes).map((key, i) => [key, i]))
const stepSources = ['variation', 'steps']
const stepCells = Array.from({ length: 16 }, (_, i) => 'offset' + (i + 1))
const stepRow = (length, name, min, value) => ({
  slots: number('Steps', length, 2, stepCells.length, '', 0, { step: 1 }),
  ...Object.fromEntries(
    stepCells.map((key, i) => [
      key,
      number(name + ' ' + (i + 1), value(i), min, 100, '%', 0, { digits: 1 })
    ])
  )
})
export const imprintStep = 4
export const imprintBands = Array.from({ length: 25 }, (_, i) => ({
  key: 'band' + (i + 1),
  to: 'toBand' + (i + 1),
  hz: 62.5 * 2 ** ((i * imprintStep) / 12)
}))
const eqShapes = { bell: 'Bell', low: 'Low shelf', high: 'High shelf' }
const eqBands = [
  ['low', 120],
  ['bell', 1000],
  ['high', 6000]
].map(([type, base], i) => ({
  type,
  base,
  shape: 'shape' + (i + 1),
  freq: 'freq' + (i + 1),
  gain: 'gain' + (i + 1),
  width: 'width' + (i + 1)
}))

const phaseModes = {
  reset: { name: 'Reset', hint: 'Same start' },
  random: { name: 'Random', hint: 'Each strike' },
  resume: { name: 'Resume', hint: 'Pause in rests' },
  free: { name: 'Free', hint: 'Run through rests' }
}
const sourceLevel = (initial) => ({
  level: range('Level', initial),
  pan: percent('Pan')
})
const ratioStops = [
  1 / 8, 1 / 6, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4, 1, 5 / 4, 4 / 3, 3 / 2,
  2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12
]
const tuning = {
  pitch,
  ratio: number('Ratio', 1, 1 / 8, 12, '', 12 - 1 / 8, {
    digits: 4,
    log: true,
    depthScale: 0.01,
    excursion: (ratio) => ratio / 100,
    stops: ratioStops,
    hint: 'Frequency ratio · 3:2 or 1.5'
  }),
  cents: number('Fine', 0, -100, 100, 'ct', 100, { digits: 1 }),
  offsetHz: number('Offset', 0, -10, 10, 'Hz', 10, {
    digits: 2,
    centerScale: 0.18,
    detents: [0],
    excursion: () => 0.5,
    hint: '1 Hz gives one beat/s at unison'
  })
}
const oscillator = {
  on: toggle,
  ...tuning,
  phase: range('Phase'),
  restart: {
    ...choice('Phase start', Object.values(phaseModes)),
    hint: 'Starting phase'
  },
  width: { ...range('Double', 8), hint: 'Second tone up to +25 cents' },
  ...sourceLevel(80)
}
const env = {
  a: time('Attack', 2),
  d: time('Decay', 280),
  s: range('Sustain', 68),
  r: time('Release', 140, 9000),
  curve: percent('Decay bend', -35),
  attackBend: percent('Attack bend'),
  ease: { ...range('Attack ease'), hint: 'S-shaped attack' },
  releaseBend: percent('Release bend', -35)
}
const sync = { ...flag('Beat sync', 0), format: (v) => (v ? 'Beats' : 'ms') }
const rateSync = { ...sync, timing: 'rate', format: (v) => (v ? 'Beats' : 'Hz') }
const scan = {
  sync,
  time: time('Travel', 1700, 10000),
  seek: range('Position', 0),
  clock: choice('Scan', ['Once', 'Loop', 'Bounce', 'Manual'])
}
const tableTravel = {
  clock: { ...scan.clock, initial: 3 },
  reverse,
  sync,
  time: time('Travel', 1200, 30000, 20),
  end: range('End', 100),
  endRow: range('End row'),
  curve: { ...percent('Bend'), hint: 'Positive reaches the end sooner' },
  fade: number('Return', 8, 0, 50, '%', 50, {
    digits: 1,
    hint: 'Loop crossfade'
  })
}
const tableCoordinates = {
  seek: scan.seek,
  row: { ...range('Row'), hint: 'Blend rows' },
  spreadX: { ...percent('Spread X'), hint: 'Spread voices across waves' },
  spreadY: { ...percent('Spread Y'), hint: 'Spread voices across rows' }
}
// both heads read the same drawing. keep one set of units, ranges and scan modes.
const pathControls = { ...tableCoordinates, ...tableTravel }
const groupPath = Object.fromEntries(
  Object.keys(pathControls).map((key) => [key, 'group' + key[0].toUpperCase() + key.slice(1)])
)
const followScan = tableTravel.clock.options.length
const groupControls = Object.fromEntries(
  Object.entries(groupPath).map(([key, id]) => {
    const control = pathControls[key]
    const name = 'Group ' + control.name.toLowerCase()
    return [
      id,
      key === 'clock'
        ? choice(name, [...control.options, 'Follow'], followScan)
        : { ...control, name }
    ]
  })
)
// one reference pitch for resonators. the played key sounds as written at full tracking.
const resonatorPitch = {
  tune: hz('Pitch', 261.6255653005986, 24, 6000),
  key: { ...range('Track', 100), noteOnly: true }
}

const pitchRatio = (name, initial, hint) =>
  number(name, initial, 1, 8, '×', 7, {
    digits: 3,
    log: true,
    ratioBase: 'tune',
    detents: ratioStops.filter((r) => r >= 1 && r <= 8),
    hint
  })
const loopDrive = number('Drive', 0, 0, 30, 'dB', 30, {
  digits: 2,
  centerScale: 0.25,
  hint: 'Saturate the return · Gold shows the peak reduction'
})
export const meshLines = ['A', 'B', 'C', 'D'].map((name) => ({
  name,
  pitch: name === 'A' ? 'tune' : 'ratio' + name,
  pickup: 'pickup' + name,
  tap: 'line ' + name
}))
const meshRatio = (line, initial) =>
  pitchRatio(line + ' : A', initial, 'Relative to A · Enter ratio, Hz or note')

const wireControls = {
  decay: { ...time('Ring', 1400, 10000, 40), hint: 'Time to fade 60 dB' },
  damp: { ...range('Damp', 38), hint: 'Fade high tones faster' },
  position: number('Pick', 21, 2, 50, '%', 48, {
    digits: 1,
    detents: [8, 6, 5, 4, 3, 2].map((d) => 100 / d),
    hint: '50% is the centre'
  })
}
const wireStretch = { ...range('Stiffness'), hint: 'Stretch upper modes' }

const geometries = ['String', 'Plate', 'Drum', 'Bell']
export const strikeMaps = { harmonic: 'Harmonic', surface: 'Surface', bars: 'Bars' }
const strikeControls = {
  strikeMap: choice('Strike map', Object.values(strikeMaps)),
  mallet: { ...range('Mallet'), hint: 'Width of the strike' }
}
const touchControls = {
  spot: { ...range('Point', 50), hint: 'Where the hand touches body A' },
  press: { ...range('Press'), hint: 'Damp the motion at this point' },
  breadth: { ...range('Width'), hint: 'Width of the contact' }
}
const bridgeControls = {
  coupling: number('Couple', 0, 0, 18, 'Hz', 18, {
    digits: 2,
    hint: 'Coupling · 4 Hz transfers in 125 ms'
  }),
  partner: choice('Body B', ['Same', ...geometries]),
  interval: transpose('Interval', 24),
  ringB: time('Ring B', 1400, 6500),
  felt: { ...range('Felt'), hint: 'Damp body B' },
  aim: balance('Hit B', 0, 'Strike balance'),
  pickup: balance('Hear B', 0, 'Output balance')
}

const driveModels = ['Soft clip', 'Fold', 'Asymmetry', 'Hard clip', 'Round', 'Chebyshev']
export const chebyshevDrive = driveModels.indexOf('Chebyshev')
const driveWeights = [76, 0, -18, 0, 6, 0, 0, 0]
export const driveHarmonics = driveWeights.map((_, i) => 'h' + (i + 1))

const sampleReaders = ['Once', 'Loop', 'Bounce', 'Grains', 'Orbit']
const strokeDirection = choice('Strokes', ['Both', 'Right', 'Left'])
function pickedNumbers(bits) {
  const numbers = []
  for (let i = 1; bits; bits >>>= 1, ++i) {
    if (bits & 1) numbers.push(i)
  }
  return numbers.join(' ') || 'None'
}

const hitCount = 16
const hitPattern = {
  first: number('First', 1, 1, hitCount, '', hitCount - 1, { step: 1, hint: 'Start counting here' }),
  every: number('Every', 1, 1, hitCount, '', hitCount - 1, { step: 1, hint: 'Count incoming hits' }),
  direction: strokeDirection,
  hitMask: number('Picked hits', 1, 0, 2 ** hitCount - 1, '', 0, { step: 1, format: pickedNumbers })
}
const grainLaunches = ['Cloud', 'Trigger', 'At strike', 'Hits']
export const hitLaunch = grainLaunches.indexOf('Hits')
export const grainRead = sampleReaders.indexOf('Grains')
export const orbitRead = sampleReaders.indexOf('Orbit')
export const hitFields = Object.keys(hitPattern)
export const hitSteps = hitFields.filter((key) => key !== 'direction')
export const grainFields = [
  'size', 'speed', 'density', 'spray', 'spread', 'gate', 'skew', 'trigger', 'threshold', 'gap',
  ...hitFields, 'pitchSource'
]

const svfShapes = ['Low pass', 'Band pass', 'High pass', 'Notch', 'Low 24', 'Vowel']
export const vowelType = svfShapes.indexOf('Vowel')
export const vowelControls = {
  ratio: number('F2:F1', 1.76, 1 / 8, 12, '×', 72, {
    log: true,
    logPitch: true,
    digits: 2,
    stops: ratioStops,
    ratioBase: 'cut',
    hint: 'Second formant relative to cutoff'
  }),
  balance: { ...percent('Balance'), hint: 'First formant (−) to second (+)' }
}

const filterPorts = {
  on: toggle,
  cut: hz('Cutoff', 2200),
  fm: number('Filter FM', 0, -48, 48, 'st', 48, {
    digits: 2,
    noteOnly: true,
    hint: 'Cutoff shift at full input'
  }),
  q: range('Reso', 20),
  mix: range('Mix', 100),
  key: { ...percent('Track'), noteOnly: true }
}
// ladder models share input gestures. each keeps its own output trim.
const filterDrive = (initial) => db('Input', initial, 0, 36)
const filterTrim = () => ({ ...db('Trim', 0, -24), digits: 2 })
const ladderPorts = {
  ...filterPorts,
  poles: blendStops('Output', 2, ladderStops, -1),
  push: filterDrive(10),
  bass: { ...range('Boost', 85), hint: 'Restore level lost to resonance' }
}
const ladderCells = { ...range('Cells', 75), hint: 'Drive per stage' }
const ringingFilters = ['sweep', 'transistor', 'cascade', 'diode', 'edge', 'junction']
const resonanceOnset = 90
const filterEngines = ['filter', 'ladder', ...ringingFilters, 'rise']
// Direction and range are independent. The first three values are also
// the original Normal, opposite polarity and Inverted settings.
export const routeModes = { convert: 1, reverse: 2 }
function responseRange(signed) {
  const labels = Array.from({ length: 4 }, (_, mode) => {
    const low = signed !== !!(mode & routeModes.convert) ? '−1' : '0'
    return mode & routeModes.reverse ? '1 → ' + low : low + ' → 1'
  })
  return choice('Range', labels)
}

const operations = {
  add: 'Add',
  multiply: 'Multiply',
  subtract: 'Subtract',
  lower: 'Lower',
  higher: 'Higher',
  blend: 'Blend'
}
export const blendOperation = Object.keys(operations).indexOf('blend')
const envelopeClocks = { key: 'Key', part: 'Part' }
const contourClocks = { ...envelopeClocks, song: 'Song' }
const contourModes = {
  hold: 'Hold',
  bounce: 'Bounce',
  loop: 'Loop',
  scan: 'Scan',
  trigger: 'Trigger',
  hits: 'Hits'
}
const holdClocks = ['Beat', 'Trigger', 'At strike', 'Hits']
const stepClocks = [
  { name: 'Input', hint: 'Pick by level' },
  { name: 'Hits', hint: 'Contact or Dust' },
  { name: 'Trigger', hint: 'Next on each rise' },
  { name: 'Beat', hint: 'One step per division' }
]
const hitClock = (key, options, port) => ({
  key,
  value: options.indexOf('Hits'),
  beat: options.indexOf('Beat'),
  trigger: options.indexOf('Trigger'),
  port
})
export const hitClocks = {
  contour: hitClock('mode', Object.values(contourModes), 'seek'),
  hold: hitClock('clock', holdClocks, 'trigger'),
  steps: hitClock('clock', stepClocks.map((o) => o.name), 'level')
}
export const readsHits = (m) => {
  const clock = hitClocks[m?.kind]
  return !!clock && m[clock.key] === clock.value
}
export const readsBeat = (m) => {
  const clock = hitClocks[m?.kind]
  return !!clock && m[clock.key] === clock.beat
}
export const triggerPort = (m) => {
  const clock = hitClocks[m?.kind]
  if (clock && m[clock.key] === clock.trigger) return clock.port
}
export const clockedSteps = (m) => m.kind === 'steps' && m.clock > 0
export const holdsStrength = (m) => m.kind === 'hold' && readsHits(m) && m.input === 1
const scanMode = Object.keys(contourModes).indexOf('scan')
const triggerMode = hitClocks.contour.trigger
const scansContour = (m) => m.kind === 'contour' && m.mode === scanMode
const triggersContour = (m) => m.kind === 'contour' && m.mode === triggerMode
const inputContour = (m) =>
  m.kind === 'contour' && (scansContour(m) || triggersContour(m) || readsHits(m))
export const songClock = Object.keys(contourClocks).indexOf('song')
const songContour = (m) => m.kind === 'contour' && m.clock === songClock && !inputContour(m)
const drivenContour = (m) => inputContour(m) || songContour(m)
const triggerControls = (gap) => ({
  threshold: { ...range('Threshold', 25), min: 1 },
  gap: { ...ms('Gap', gap, 500), hint: 'Minimum time between triggers' }
})
const triggerInput = { trigger: range('Trigger'), ...triggerControls(0) }
const repeatSteps = 32
const strikePitch = number('Pitch', 0, -24, 24, 'st', 0, { step: 1 })
const repeatStarts = { press: 'Press', beat: 'Beat', join: 'Join' }
const repeatKeys = { chord: 'Chord', up: 'Up', down: 'Down', played: 'Played', last: 'Last' }
const repeatOrder = Object.fromEntries(Object.keys(repeatKeys).map((key, i) => [key, i]))
// beat lengths are in quarter notes. a synced time and its modulation
// share one continuous scale, in milliseconds at the reference tempo.
const referenceBpm = 120
const echoLimit = 2000
const echoOffset = 0.006
// The last head sets the length of one trip. Earlier heads can cross
// without moving another tap's controls, modulation or monitor.
export const delayTaps = [1 / 2, 1 / 4, 3 / 4, 1 / 8, 3 / 8, 5 / 8, 7 / 8, 1].map(
  (position, i) => ({
    name: position === 1 ? 'End' : 'Tap ' + (i + 1),
    at: position === 1 ? null : 'tapAt' + (i + 1),
    level: 'tapLevel' + (i + 1),
    pan: 'tapPan' + (i + 1),
    tune: 'tapTune' + (i + 1),
    position
  })
)
export const tapParams = ({ at, level, pan, tune }) => [at, level, pan, tune]
const tapControls = {}
for (const { name, at, level, pan, tune, position } of delayTaps) {
  if (at)
    tapControls[at] = {
      ...number(name + ' time', position * 100, 0, 100, '%', 50, { digits: 2 }),
      detents: [1 / 8, 1 / 6, 1 / 4, 1 / 3, 3 / 8, 1 / 2, 5 / 8, 2 / 3, 3 / 4, 5 / 6, 7 / 8].map(
        (t) => t * 100
      )
    }
  tapControls[level] = range(name + ' level', at ? 0 : 100)
  tapControls[pan] = percent(name + ' pan')
  tapControls[tune] = { ...transpose(name + ' tune', 24), excursion: () => 7 }
}
export const tapKeys = Object.keys(tapControls)
export const tapFields = [...tapKeys, 'tapAfter']
// Image-source order in the plan, then the elevation.
export const roomSurfaces = ['Left', 'Right', 'Front', 'Back', 'Floor', 'Ceiling'].map(
  (name, i) => ({
    name,
    level: 'reflect' + name,
    highs: 'highs' + name,
    tap: name.toLowerCase() + (i < 4 ? ' wall' : '')
  })
)
const surfaceControls = {}
for (const { name, level, highs } of roomSurfaces) {
  surfaceControls[level] = number(name + ' reflection', 100, 0, 200, '%', 100, {
    digits: 1,
    detents: [100]
  })
  surfaceControls[highs] = range(name + ' highs', 100)
}
export const surfaceFields = Object.keys(surfaceControls)

export const trailSteps = 8
export const trailBands = [0, 0, 1, 1, 3, 2, 5, 4, 6].map((step, i, all) => ({
  key: 'arrival' + (i + 1),
  name: i === 0 ? 'Bass' : i === all.length - 1 ? 'Air' : 'Band ' + (i + 1),
  step
}))
const noteLengths = {
  '1/32': 1 / 8,
  '1/16T': 1 / 6,
  '1/32.': 3 / 16,
  '1/16': 1 / 4,
  '1/8T': 1 / 3,
  '1/16.': 3 / 8,
  '1/8': 1 / 2,
  '1/4T': 2 / 3,
  '1/8.': 3 / 4,
  '1/4': 1,
  '1/2T': 4 / 3,
  '1/4.': 3 / 2,
  '1/2': 2,
  '1/1T': 8 / 3,
  '1/2.': 3,
  '1/1': 4,
  '2/1': 8,
  '4/1': 16
}
// keep saved indices stable while sharing the same musical divisions.
const periods = (first, max) =>
  Object.fromEntries(
    [...new Set([...first, ...Object.keys(noteLengths)])]
      .filter((name) => noteLengths[name] <= max)
      .map((name) => [name, noteLengths[name]])
  )
const repeatRates = periods(
  ['1/32', '1/16T', '1/16', '1/8T', '1/8', '1/4T', '1/8.', '1/4', '1/2'],
  2
)
const lfoRates = periods(['1/16', '1/8', '1/4', '1/2', '1/1', '2/1', '4/1'], 16)
function division(name, rates) {
  const options = Object.keys(rates)
  const order = options.map((_, i) => i).sort((a, b) => rates[options[a]] - rates[options[b]])
  return { ...choice(name, options, 2), order }
}
const stepCount = (name, initial, min = 1) =>
  number(name, initial, min, repeatSteps, '', 0, { step: 1 })
const swing = number('Swing', 0, -48, 48, '%', 0, { step: 1 })
const mixers = ['parallel', 'groups']
const mixControls = { on: toggle, mix: range('Mix', 100) }
const transientWindow = time('Window', 26, 200, 2)
const phaseBands = (spread, focus, count) => ({
  spread: number('Spread', spread, 0, 6, 'oct', 6, { digits: 2 }),
  q: { ...range('Focus', focus), hint: 'Narrow the bands' },
  notches: count
})
const allTeeth = 2 ** 16 - 1
export const harmonicSelections = {
  Fundamental: 1,
  'First four': 15,
  'First eight': 255,
  Odd: allTeeth / 3,
  Even: (2 * allTeeth) / 3,
  All: allTeeth
}
export const splitInputs = [
  { id: 'copy', name: 'Copy', linear: true },
  { id: 'bands', name: 'Bands', ports: ['Low', 'High'], controls: ['cut'], linear: true },
  { id: 'attack', name: 'Attack', ports: ['Attack', 'Body'], controls: ['window'] },
  { id: 'mid_side', name: 'Mid/Side', ports: ['Mid', 'Side'] },
  { id: 'cycles', name: 'Cycles', ports: ['Alternate cycles', 'Other cycles'], controls: ['every'] },
  {
    id: 'stripes',
    name: 'Stripes',
    ports: ['Stripes', 'Gaps'],
    controls: ['cut', 'spread', 'q', 'notches'],
    linear: true
  },
  {
    id: 'harmonics',
    name: 'Harmonics',
    ports: ['Harmonics', 'Rest'],
    controls: ['tune', 'key', 'q', 'teeth'],
    linear: true
  },
  {
    id: 'balance',
    name: 'Balance',
    ports: ['Input A', 'Input B'],
    controls: ['balance'],
    linear: true
  }
]

const airControls = {
  air: { ...range('Air'), hint: 'Spread the selected tones into noise' },
  airWidth: {
    ...hz('Width', 64, 1, 480),
    hint: 'Width at half power · Drag Key here to follow pitch'
  }
}

const partialLimit = 128
const bandControls = {
  window: choice('Region', ['Group', 'Band']),
  centre: number('Centre', 8, 1, partialLimit, '', 24, {
    digits: 2,
    log: true,
    hint: 'Centre harmonic at the root key'
  }),
  radius: number('Radius', 5, 0.25, partialLimit, '', 24, {
    digits: 2,
    log: true,
    hint: 'Half-width in harmonics'
  }),
  tracking: {
    ...range('Track', 100),
    hint: '0% fixed · 100% follows pitch'
  },
  life: number('Length', 1, 0.0625, 16, '×', 4, {
    digits: 3,
    log: true,
    hint: 'Group decay time'
  })
}

// the attack drawing, in milliseconds and Hz. each noise band keeps
// its own seed so moving one tap never changes another's sound.
const contactPoint = {
  at: { ...ms('Start', 0, 2000, 0), digits: 2 },
  hz: hz('Pitch', 560),
  level: percent('Gain', 48),
  rise: { ...time('Rise', 0.28, 100, 0.06), digits: 2 },
  decay: { ...time('Tail', 8, 500, 0.08), digits: 2 },
  width: number('Band', 0, 0, 14000, 'Hz', 0, { digits: 1, centerScale: 40 }),
  bend: number('Bend', 0, -48, 48, 'st', 0, { digits: 2 }),
  sweep: { ...time('Glide', 4, 400, 0.08), digits: 2 },
  seed: number('Grain', 1, 1, 65535, '', 0, { step: 1 }),
  place: number('Place', 0, 0, 99.5, '%', 0, { digits: 1, optional: true })
}

const restrike = {
  ...ms('Re-strike', 0, 500, 0),
  hint: 'Same pitch only · 0 lets it ring'
}
const cutAt = number('Full cut at', 1, 1, 127, '', 0, {
  step: 1,
  hint: 'Softer hits damp the ringing note'
})

const defs = {
  part: {
    on: toggle,
    velLow: number('Low velocity', 1, 1, 127, '', 0, { step: 1 }),
    velHigh: number('High velocity', 127, 1, 127, '', 0, { step: 1 }),
    keyLow: number('Low key', 0, 0, 127, '', 0, { step: 1 }),
    keyHigh: number('High key', 127, 0, 127, '', 0, { step: 1 }),
    fade: number('Fade', 0, 0, 63, 'vel', 0, { step: 1 }),
    keyFade: number('Key fade', 0, 0, 63, 'st', 0, { step: 1 }),
    keyRole: {
      ...choice('Chord', Object.values(chordNotes)),
      hint: 'One key is lowest and highest'
    },
    stack: number('Stack', 1, 1, 4, '', 0, { step: 1 })
  },
  pad: {
    on: toggle,
    altMax: number('Alt ≤', 75, 0, 127, '', 0, { step: 1 }),
    level: number('Level', 0, -48, 12, 'dB', 0, { digits: 1 }),
    pan: number('Pan', 0, -100, 100, '%', 0, { digits: 1 }),
    note: number('Pitch', 48, 12, 108, '', 48, {
      step: 1,
      depthUnit: 'st',
      excursion: () => 2,
      hint: 'Root note for every stroke on this pad'
    }),
    cutAt,
    restrike,
    cutTime: number('Damping', 8, 0.1, 500, 'ms', 0, {
      digits: 1,
      log: true,
      hint: 'Time to damp a ringing hit'
    })
  },
  osc: {
    ...oscillator,
    shape: waveShape,
    skew: range('Warp', 50),
    sub: {
      ...range('Divide'),
      hint: 'Blend the divided tone with the main wave'
    },
    subTurns: number('Division', 2, 2, 8, '', 0, {
      step: 1,
      format: (v) => '÷' + v,
      hint: 'Main cycles per lower cycle'
    }),
    subWave: {
      ...blendStops('Sub wave', 0, ['Sine', 'Square', 'Pulse']),
      hint: 'Change the upper harmonics at a steady fundamental'
    },
    ...stackControls,
    pulseMix: {
      ...percent('Pulse'),
      hint: 'Add (+) or subtract (−) a pulse'
    },
    duty: number('Duty', 50, 2, 98, '%', 96, {
      digits: 1,
      hint: 'Width of the added pulse'
    }),
    ...peakControls,
    ...waveSpread,
    charge: {
      ...range('Charge'),
      hint: 'Curve the saw and pulse'
    }
  },
  wave: {
    ...oscillator,
    morph: range('Morph', 18),
    tilt: percent('Tilt'),
    odd: percent('Odd'),
    split: number('Split', 9, 2, 24, '', 0, { step: 1 }),
    top: range('Highs', 100),
    low: range('Lows', 100),
    ...stackControls
  },
  take: {
    on: toggle,
    pitch,
    cents: oscillator.cents,
    root: number('Root', 60, 12, 108, '', 0, { step: 1 }),
    track: range('Track', 100),
    start: range('Start'),
    end: range('End', 100),
    fade: ms('Fade', 0.5, 80),
    ...sourceLevel(100),
    clock: choice('Read', sampleReaders),
    gate: choice('Launch', grainLaunches),
    ...triggerInput,
    skew: { ...range('Peak', 8), detents: [50], hint: 'Where the grain is loudest' },
    seek: range('Position', 25),
    size: time('Size', 72, 450, 5),
    speed: number('Speed', 0, -2, 2, '×', 2, {
      digits: 2,
      centerScale: 0.1,
      detents: [-1, 0, 1],
      hint: 'Zero holds the position'
    }),
    density: number('Density', 3, 0.5, 6, '×', 5, {
      digits: 2,
      detents: [1, 2, 3, 4, 5],
      hint: 'Overlapping grains'
    }),
    spray: ms('Spray', 7, 500, 75),
    spread: range('Spread'),
    orbitSpan: number('Span', 4, 0.1, 100, 'ms', 24, {
      digits: 2,
      log: true,
      hint: 'Sample length per half cycle'
    }),
    first: hitPattern.first,
    every: hitPattern.every,
    pitchSource: choice('Track pitch', ['Key', 'Hit']),
    direction: hitPattern.direction,
    hitMask: hitPattern.hitMask
  },
  soundboard: {
    on: toggle,
    root: number('Low key', 48, 0, 104, '', 0, { step: 1, hint: 'First of 24 ringing strings' }),
    shift: number('Move', 0, -23, 23, 'st', 23, {
      digits: 2,
      hint: 'Slide the microphone across strings that are already ringing'
    }),
    ...wireControls,
    stiffness: wireStretch,
    ...sourceLevel(100)
  },
  receive: {
    on: toggle,
    clock: choice('Read', ['Live', 'Hold', 'Reverse']),
    size: { ...time('Length', 220, 320, 12), hint: 'Loop length · set at note start' },
    wait: { ...ms('Back', 0, 180), hint: 'End this far before the first key' },
    root: number('Root', 60, 12, 108, '', 0, { step: 1 }),
    track: { ...range('Track', 100), hint: 'Playback follows pitch up to two octaves each way' },
    ...sourceLevel(100)
  },
  noise: {
    on: toggle,
    ...sourceLevel(50),
    tone: hz('Colour', 6000),
    grain: range('Grain', 0),
    color: choice('Noise', ['White', 'Pink', 'Sparse', 'Metal']),
    seed: number('Seed', 7, 1, 255, '', 0, { step: 1 })
  },
  contact: {
    on: toggle,
    pitch,
    track: range('Track', 0),
    stretch: number('Stretch', 1, 0.25, 4, '×', 2, {
      digits: 3,
      log: true,
      hint: 'Stretch time, keep pitch'
    }),
    touch: {
      ...percent('Touch'),
      hint: 'Soften or sharpen the attack'
    },
    seed: number('Seed', 0, 0, 999, '', 0, {
      step: 1,
      hint: 'Reseed all bands'
    }),
    ...sourceLevel(55),
    spacing: number('Spacing', 1, 0.0625, 4, '×', 2, {
      digits: 4,
      log: true,
      detents: [0.125, 0.25, 0.5, 1, 2],
      hint: 'Move starts together or apart · keep each tail'
    }),
    texture: { ...percent('Texture'), hint: 'Grain position · read once per strike' },
    clock: choice('Play', ['Timed', 'Rake']),
    seek: { ...range('Position'), hint: 'Cross a mark to play it · stop to let it ring' },
    direction: strokeDirection
  },
  field: {
    on: toggle,
    ...sourceLevel(64),
    ...scan,
    tilt: percent('Tilt'),
    shift: transpose('Shift', 24, 1),
    focus: range('Focus', 50),
    key: range('Track', 0),
    seed: number('Seed', 17, 1, 999, '', 0, { step: 1 }),
    ridges: {
      ...range('Ridges'),
      hint: 'Repeat the texture on each pass'
    }
  },
  bank: {
    on: toggle,
    ...scan,
    ...bandControls,
    time: { ...scan.time, initial: 500 },
    pitch,
    cents: oscillator.cents,
    ...sourceLevel(68),
    stretch: number('Stretch', 0, -60, 60, 'ct/oct', 60, { digits: 1 }),
    follow: range('Follow', 0),
    root: number('Root', 60, 12, 108, '', 0, { step: 1 }),
    gain: db('Group', 0, -60, 18),
    tune: transpose('Shift', 24),
    stagger: {
      ...percent('Stagger'),
      hint: 'Low first (+) · High first (−)'
    },
    firstPan: percent('First pan'),
    lastPan: percent('Last pan'),
    ...airControls
  },
  pulse: {
    ...oscillator,
    density: number('Density', 10, 2, 22, '', 16, { digits: 2 }),
    bite: range('Bite', 52),
    bend: range('Sweep', 64),
    core: range('Core', 62),
    detail: range('Detail', 0),
    drift: percent('Fall', 10),
    motion: time('Motion', 85, 1800),
    ...stackControls,
    ...peakControls
  },
  filter: {
    ...filterPorts,
    type: choice('Filter', svfShapes),
    trim: filterTrim(),
    ...vowelControls
  },
  ladder: { ...ladderPorts, trim: filterTrim() },
  sweep: {
    ...filterPorts,
    morph: { ...range('Morph'), hint: 'Low pass to high pass' },
    band: { ...range('Centre'), hint: 'Centre mix · notch to band pass' },
    push: filterDrive(8),
    trim: filterTrim()
  },
  transistor: {
    ...ladderPorts,
    trim: filterTrim(),
    cells: ladderCells,
    feedback: {
      ...percent('Return'),
      hint: 'Peak at cutoff or two octaves below'
    },
    bias: { ...percent('Bias'), hint: 'Soften the lower (−) or upper (+) half in each cell' }
  },
  edge: {
    ...filterPorts,
    type: choice('Filter', ['Low pass', 'High pass']),
    push: filterDrive(10),
    clip: { ...range('Clip', 70), hint: 'Blend in clipping' },
    trim: filterTrim(),
    load: { ...range('Load'), hint: 'Strong hits soften resonance' },
    bias: { ...percent('Bias'), hint: 'Clip the lower (−) or upper (+) half sooner' }
  },
  drive: {
    on: toggle,
    type: choice('Drive', driveModels),
    drive: db('Input', 6, 0, 36),
    tone: hz('Tone', 9000, 140),
    mix: range('Mix', 65),
    trim: db('Trim', -3, -24),
    tilt: number('Tilt', 0, -10, 10, 'dB', 10, {
      digits: 1,
      hint: 'Drive lows (−) or highs (+)'
    }),
    ...Object.fromEntries(
      driveHarmonics.map((key, i) => [key, percent('H' + (i + 1), driveWeights[i])])
    )
  },
  string: {
    on: toggle,
    ...resonatorPitch,
    ...wireControls,
    mix: range('Mix', 100),
    stiffness: wireStretch
  },
  body: {
    on: toggle,
    mode: choice('Geometry', geometries),
    ...resonatorPitch,
    decay: time('Ring', 600, 6500),
    damp: range('Damp', 42),
    stretch: percent('Stretch'),
    position: range('Strike', 30),
    mix: range('Mix', 88),
    ...bridgeControls,
    ...touchControls,
    ...strikeControls,
    ...airControls
  },
  amp: {
    on: toggle,
    ...env,
    wait: ms('Onset', 0, 500),
    level: { ...db('Part out', -5), hint: 'Part level after inserts' },
    pan: { ...percent('Pan'), hint: 'Part pan after inserts' },
    gate: choice('Trigger', ['Key down', 'Key up']),
    length: ms('Hold', 0, 1800),
    duration: number('Duration', 100, 25, 400, '%', 300, {
      digits: 1,
      log: true,
      detents: [50, 100, 200]
    }),
    pitch: {
      ...transpose('Pitch', 48),
      hint: 'Transpose part'
    },
    stackDetune: stackControls.detune,
    stackPan: { ...range('Spread', 72), hint: 'Stereo spread per side' },
    velocityOut: {
      ...range('Velocity → Out', 100),
      detents: [50],
      hint: 'Apply velocity at Amp or after the part effects'
    }
  },
  env: {
    on: toggle,
    ...env,
    s: range('Sustain', 0),
    wait: ms('Delay', 0, 1000),
    clock: choice('Start', Object.values(envelopeClocks))
  },
  contour: {
    on: toggle,
    clock: choice('Start', Object.values(contourClocks)),
    mode: choice('Cycle', Object.values(contourModes), 1),
    time: time('Travel', 1200, 30000, 1),
    r: time('Release', 320, 15000, 1),
    sync,
    lift: {
      ...choice('On lift', ['Release', 'Freeze'], 0),
      hint: 'Release or hold at key up'
    },
    seek: { ...range('Input'), hint: 'Scan or trigger the curve' },
    ...triggerControls(50),
    ...hitPattern
  },
  lfo: {
    on: toggle,
    rate: number('Rate', 0.6, 0.025, 25, 'Hz', 0, { digits: 3, log: true }),
    phase: range('Phase'),
    type: choice('Shape', Object.values(lfoShapes)),
    clock: choice('Clock', Object.values(lfoClocks)),
    division: division('Period', lfoRates),
    bend: percent('Skew'),
    seed: number('Seed', 0, 0, 999, '', 0, {
      step: 1,
      hint: 'Choose a sequence for Random and Drift'
    })
  },
  map: {
    on: toggle,
    input: choice('Input', ['Key', 'Velocity', 'Pressure', 'Wheel']),
    start: number('Start', 48, 0, 127, '', 0, { step: 1 }),
    end: number('End', 84, 0, 127, '', 0, { step: 1 }),
    curve: percent('Bend')
  },
  variation: {
    on: toggle,
    order: choice('By', Object.values(variationModes)),
    ...stepRow(2, 'Offset', -100, (i) => (i % 2 ? 100 : -100))
  },
  macro: { value: range('Value', 50) },
  route: {
    on: toggle,
    curve: percent('Curve'),
    scale: responseRange(false),
    viaAmount: range('Via', 100),
    follow: choice('Follow', ['Last', 'Held', 'Peak'])
  },
  echo: {
    on: toggle,
    type: choice('Time changes', ['Bend', 'Jump']),
    time: time('Time', 325, echoLimit),
    sync,
    feedback: range('Feedback', 34),
    tone: hz('Tone', 3600, 180, 17500),
    width: range('Stereo', 72),
    level: db('Wet level'),
    mix: range('Mix', 20),
    spread: {
      ...percent('Offset', 26),
      detents: [1 / 2, 2 / 3, 3 / 4, 1, 5 / 4, 4 / 3, 3 / 2].map((r) => (r - 1) / echoOffset),
      hint: 'Right delay relative to left'
    },
    ...tapControls,
    tapAfter: choice('End tap', ['Before FX', 'After FX'])
  },
  main: {
    level: db('Volume', -6, -54, 3),
    stereo: range('Width', 100),
    tune: number('Transpose', 0, -24, 24, 'st', 0, { step: 1 }),
    mode: choice('Playing', ['Poly', 'Mono', 'Legato']),
    glide: ms('Glide', 65, 1600, 0),
    restrike,
    voices: number('Voices', 16, 1, 24, '', 0, { step: 1 }),
    velocity: number('Touch', 0, -100, 100, '%', 0, { digits: 1 }),
    floor: number('Floor', 11.5, 0, 100, '%', 0, { digits: 1 }),
    cutAt,
    glideSnap: number('Snap', 0, 0, 100, '%', 0, { hint: 'Glide in semitone steps' })
  },
  transport: {
    bpm: number('Tempo', 112, 45, 200, 'bpm', 0, { step: 1 }),
    swing
  },
  repeat: {
    on: toggle,
    clock: choice('Start', Object.values(repeatStarts)),
    order: choice('Keys', Object.values(repeatKeys)),
    division: division('Rate', repeatRates),
    advance: stepCount('Steps per key', 1),
    swing,
    length: stepCount('Notes', 8),
    accentLength: stepCount('Accents', 0, 0),
    velocity: choice('Touch', ['Scale', 'Fixed']),
    playback: choice('Play from', ['Steps', 'MIDI'], 1),
    channel: choice('Return', ['Off', ...Array.from({ length: 16 }, (_, i) => 'MIDI ' + (i + 1))])
  },
  event: {
    v: number('Velocity', 100, 1, 127, '', 0, { step: 1 }),
    key: number('Key', 48, 12, 108, '', 0, { step: 1 }),
    hold: number('Gate', 0.8, 0.08, 32, 'steps', 0, {
      singular: 'step',
      digits: 2,
      log: true,
      detents: [0.5, 1, 2, 4, 8, 16],
      hint: 'Amp Hold overrides note length'
    }),
    offset: number('Shift', 0, -45, 45, '%', 0, { step: 1 }),
    pitch: { ...strikePitch, hint: 'Semitones from the pad root or enter a note name' },
    tie: option('Tie across loops')
  },
  parallel: {
    ...mixControls,
    type: choice('Divide', splitInputs.map((d) => d.name)),
    cut: hz('Split', 620),
    ...phaseBands(5, 60, number('Count', 5, 1, 24, '', 0, { step: 1 })),
    window: transientWindow,
    every: number('Every', 2, 2, 8, '', 6, { step: 1, hint: 'Count cycles between picks' }),
    balance: balance('Feed B', 50, 'Balance before the effects'),
    ...resonatorPitch,
    teeth: number('Picked harmonics', harmonicSelections['First eight'], 0, allTeeth, '', 0, {
      step: 1,
      format: (bits) =>
        Object.keys(harmonicSelections).find((k) => harmonicSelections[k] === bits) ??
        pickedNumbers(bits)
    })
  },
  lane: {
    on: toggle,
    level: range('Level', 100),
    input: choice('Input', ['Whole', 'First', 'Second']),
    invert: option('Invert polarity'),
    pan: { ...percent('Pan'), detents: [0] },
    stereo: number('Width', 100, 0, 200, '%', 100, {
      digits: 1,
      detents: [100],
      hint: 'Mono at zero · original at 100%'
    })
  },
  eq: {
    on: toggle,
    ...Object.assign(
      {},
      ...eqBands.map((b, i) => {
        const band = 'Band ' + (i + 1) + ' '
        return {
          [b.shape]: choice(
            band + 'shape',
            Object.values(eqShapes),
            Object.keys(eqShapes).indexOf(b.type)
          ),
          [b.freq]: hz(band + 'frequency', b.base),
          [b.gain]: { ...db(band + 'gain', 0, -18, 18), detents: [0] },
          [b.width]: number(band + 'width', b.type === 'bell' ? 1 : 0.5, 0.08, 4, 'oct', 4, {
            digits: 2,
            log: true,
            detents: [0.5, 1, 2],
            excursion: () => 0.5
          })
        }
      })
    ),
    depth: { ...percent('Amount', 100), detents: [0] }
  },
  trails: {
    on: toggle,
    time: { ...time('Step', 125, 500, 25), span: 240 },
    sync: { ...sync, initial: 1 },
    feedback: number('Feedback', 24, 0, 88, '%', 88, { digits: 1 }),
    spread: { ...range('Spread', 38), hint: 'Pan alternate steps' },
    mix: range('Mix', 36),
    ...Object.fromEntries(
      trailBands.map(({ key, name, step }) => [
        key,
        number(name, step, 0, trailSteps, '', trailSteps, {
          step: 1,
          format: (value) => (value ? 'Step ' + value : 'Off')
        })
      ])
    )
  },
  lift: {
    on: toggle,
    mix: range('Depth', 45),
    speed: number('Time', 1, 0.1, 5, '×', 3, { digits: 2, log: true, detents: [1] }),
    up: number('Up', 100, 0, 150, '%', 100, { digits: 1, hint: 'Lift quiet detail' }),
    down: { ...range('Down', 100), hint: 'Reduce peaks' },
    threshold: db('Target', -24, -48, -9),
    trim: db('Trim', 0, -18, 12),
    bass: hz('Low split', 160, 50, 740),
    treble: hz('High split', 2800, 1100, 12000),
    low: db('Low', 0, -12, 12),
    mid: db('Mid', 0, -12, 12),
    high: db('High', 0, -12, 12)
  },
  imprint: {
    on: toggle,
    shift: { ...transpose('Shift', 24), excursion: () => 7 },
    depth: number('Detail', 85, 0, 125, '%', 100, { digits: 1, detents: [100] }),
    r: time('Release', 94, 2000, 8),
    motion: range('Follow', 100),
    mix: range('Mix', 100),
    morph: { ...range('Morph'), detents: [50] },
    ...Object.fromEntries(
      imprintBands.flatMap(({ key, to, hz }) => {
        const point = (end) => ({
          ...db(end + ' · ' + Math.round(hz) + ' Hz', 0, -30, 12),
          detents: [0]
        })
        return [
          [key, point('Tone 1')],
          [to, point('Tone 2')]
        ]
      })
    )
  },
  shifter: {
    on: toggle,
    shift: number('Shift', 4, -900, 900, 'Hz', 900, {
      digits: 2,
      centerScale: 1,
      excursion: () => 8
    }),
    spread: number('Spread', 1.2, -60, 60, 'Hz', 60, {
      digits: 2,
      centerScale: 0.5,
      excursion: () => 3
    }),
    feedback: number('Feedback', 0, -70, 70, '%', 100, { digits: 1 }),
    mix: range('Mix', 40)
  },
  transpose: {
    on: toggle,
    type: choice('Direction', ['Forward', 'Reverse']),
    tune: { ...transpose('Interval', 24), initial: 12, excursion: () => 7 },
    time: time('Window', 60, 120, 18),
    blur: { ...range('Blur'), hint: 'Scatter slice positions' },
    mix: range('Mix', 40)
  },
  chorus: {
    on: toggle,
    type: choice('Voices', ['Single', 'Trio', 'Ensemble'], 1),
    time: number('Delay', 9, 0.5, 20, 'ms', 20, { digits: 2, log: true }),
    sync: rateSync,
    rate: number('Rate', 0.36, 0.02, 6, 'Hz', 6, { digits: 2, log: true }),
    depth: number('Depth', 1.8, 0, 8, 'ms', 8, { digits: 2 }),
    spread: range('Spread', 82),
    feedback: number('Feedback', 0, -75, 75, '%', 100, { digits: 1 }),
    cut: hz('Low cut', 135, 20, 2400),
    mix: range('Mix', 32)
  },
  room: {
    on: toggle,
    time: ms('Pre-delay', 8, 150),
    size: range('Size', 44),
    bloom: { ...range('Bloom'), hint: 'Soften the first reflections' },
    decay: time('Decay', 980, 12000, 90),
    bassTime: number('Bass time', 1, 0.25, 2.5, '×', 1.5, {
      log: true,
      digits: 2,
      detents: [0.5, 1, 1.5, 2]
    }),
    bassFreq: hz('Bass edge', 230, 50, 750),
    dampFreq: hz('High edge', 2200, 900, 14000),
    damp: { ...range('Damp', 42), hint: 'Fade highs faster' },
    motion: { ...range('Motion'), hint: 'Reflection drift' },
    cut: hz('Low cut', 125, 20, 2400),
    width: range('Width', 94),
    mix: range('Mix', 22),
    position: { ...percent('Side'), detents: [0] },
    distance: range('Depth'),
    balance: { ...percent('Early/Late'), detents: [0], hint: 'Early (−) · Both (0) · Late (+)' },
    wallSpan: number('Wall span', 1, 0.35, 2, '×', 1, {
      log: true,
      digits: 2,
      detents: [1],
      hint: 'Side wall spacing'
    }),
    ceiling: number('Ceiling', 1, 0.25, 4, '×', 2, {
      log: true,
      digits: 2,
      detents: [1],
      hint: 'Height above the listener'
    }),
    ...surfaceControls
  },
  groups: mixControls,
  table: {
    ...oscillator,
    ...tableCoordinates,
    warp: { ...percent('Warp'), hint: 'Bend phase' },
    ...stackControls,
    ...tableTravel,
    odd: { ...percent('Comb'), hint: 'Cut (+) or keep (−) each multiple · at 2×, odds or evens' },
    ...groupControls,
    ...peakControls,
    ...warpControls
  },
  combine: {
    on: toggle,
    operation: choice('Operation', Object.values(operations)),
    left: { ...percent('A'), hint: 'Offset before combining' },
    right: { ...percent('B'), hint: 'Offset before combining' },
    mix: balance('Blend', 50, 'A → B')
  },
  feed: {
    on: toggle,
    level: range('Send', 25)
  },
  formant: {
    ...oscillator,
    width: { ...oscillator.width, initial: 0 },
    centre: number('Centre', 4, 0.1, 64, '×', 24, {
      digits: 2,
      log: true,
      hint: 'Harmonic at middle C'
    }),
    bandwidth: number('Width', 2, 0.08, 32, '×', 16, {
      digits: 2,
      log: true,
      hint: 'Width in harmonics at middle C'
    }),
    tracking: { ...bandControls.tracking, name: 'Centre tracking' },
    widthTrack: { ...bandControls.tracking, name: 'Width tracking' },
    core: { ...range('Core', 30), hint: 'Mix in the fundamental' },
    ...stackControls
  },
  rise: {
    ...filterPorts,
    lift: number('Lift', 16, 0, 24, 'st', 24, {
      digits: 1,
      hint: 'Cutoff rise at high levels'
    }),
    sense: { ...db('Sense', 0, -24, 24), hint: 'Turn up for soft notes' },
    trim: filterTrim()
  },
  follower: {
    on: toggle,
    a: time('Attack', 3, 500),
    r: time('Release', 125, 4000, 1),
    sense: { ...db('Sense', 6, -24, 36), hint: 'Turn up for quiet sounds' },
    type: choice('Follow', ['Level', 'Transient']),
    window: transientWindow
  },
  slew: {
    on: toggle,
    level: range('Input'),
    a: time('Rise', 35, 6000, 0.1),
    r: time('Fall', 160, 6000, 0.1)
  },
  hold: {
    on: toggle,
    level: range('Input'),
    clock: choice('Capture', holdClocks),
    division: { ...division('Period', lfoRates), initial: 1 },
    swing,
    ...triggerInput,
    ...hitPattern,
    input: choice('Value', ['Input', 'Strength'])
  },
  compressor: {
    on: toggle,
    type: choice('Release mode', ['Fixed', 'Adaptive'], 1),
    threshold: db('Threshold', -18, -54, 0),
    ratio: number('Ratio', 3, 1, 20, ':1', 19, {
      log: true,
      digits: 2,
      stops: [1, 1.5, 2, 3, 4, 6, 8, 12, 20],
      format: (v) => Number(v.toFixed(2)) + ':1'
    }),
    a: { ...time('Attack', 10, 120), span: 120 },
    r: time('Release', 120, 2000, 10),
    cut: number('Low cut', 40, 0, 600, 'Hz', 600, {
      centerScale: 40,
      hint: 'Filter the detector only'
    }),
    mix: range('Mix', 100),
    trim: db('Trim', 0, -12, 18)
  },
  diode: { ...ladderPorts, trim: filterTrim(), cells: ladderCells },
  wire: {
    on: toggle,
    link: choice(
      'Audio input',
      audioLinks.map((mode) => mode.name)
    ),
    depth: { ...range('Depth', 24), centerScale: 4, excursion: () => 2 },
    ...syncControls
  },
  phaser: {
    on: toggle,
    cut: hz('Centre', 800),
    ...phaseBands(1.5, 20, number('Stages', 3, 1, 96, '', 0, { step: 1, log: true })),
    mix: { ...range('Mix', 50), detents: [50], hint: '50% notches · 100% dispersion' }
  },
  diffuser: {
    on: toggle,
    time: number('Length', 64, 3, 240, 'ms', 120, { digits: 1, log: true }),
    density: { ...range('Density', 78), hint: 'Distinct hits to a soft wash' },
    balance: { ...percent('Shape'), detents: [0], hint: 'Attack (−) · Swell (+)' },
    mix: range('Mix', 36)
  },
  convolve: {
    on: toggle,
    start: range('Start'),
    time: number('Length', 40, 0.25, 64, 'ms', 64, { digits: 2, log: true }),
    pitch: number('Tune', 0, -12, 12, 'st', 24, { digits: 2 }),
    fade: range('Fade', 32),
    reverse,
    trim: filterTrim(),
    mix: range('Mix', 42)
  },
  junction: {
    ...filterPorts,
    morph: { ...range('Morph'), detents: [50], hint: 'Input · low, band or high' },
    push: filterDrive(10),
    trim: filterTrim()
  },
  steps: {
    on: toggle,
    level: range('Input'),
    ...stepRow(5, 'Step', 0, (i) => Math.min(i * 25, 100)),
    clock: choice('Advance', stepClocks),
    division: { ...division('Step length', lfoRates), initial: 0 },
    swing,
    shift: number('Shift', 0, 1 - stepCells.length, stepCells.length - 1, '', stepCells.length - 1, {
      step: 1, excursion: () => 1, hint: 'Move the row left or right on the next advance'
    }),
    ...hitPattern,
    order: choice('On hit', [
      { name: 'Advance', hint: 'Next step' },
      { name: 'Follow', hint: 'Mark or pulse number' }
    ]),
    ...triggerControls(0)
  },
  bow: {
    on: toggle,
    ...tuning,
    speed: { ...percent('Speed', 50), detents: [0], hint: 'Reverse through zero' },
    force: { ...range('Pressure', 50), hint: 'Lift at zero' },
    position: number('Point', 12, 6, 26, '%', 20, {
      digits: 1,
      hint: 'Distance from the bridge'
    }),
    damp: { ...range('Damp', 34), hint: 'Soften high harmonics' },
    decay: { ...time('Ring', 1800, 10000, 100), hint: 'Free string after lift' },
    ...sourceLevel(78)
  },
  snare: {
    on: toggle,
    tune: { ...hz('Tune', 340, 150, 1200), hint: 'Centre pitch of the wires' },
    threshold: { ...db('Gap', -34, -66, 0), hint: 'Level that reaches the closest resting wire' },
    decay: { ...time('Ring', 130, 800, 22), span: 350, hint: 'Time for a free wire to fade 60 dB' },
    bite: { ...range('Hardness', 76), hint: 'Stiffness at contact' },
    spread: { ...range('Spread', 48), hint: 'Distance between tunings' },
    mix: range('Mix', 38)
  },
  dust: {
    on: toggle,
    sync: rateSync,
    rate: number('Rate', 32, 0.5, 640, 'Hz', 640, {
      digits: 2,
      log: true,
      excursion: (value) => Math.max(4, value * 2)
    }),
    scatter: { ...range('Scatter', 72), hint: 'Vary the gaps and strength' },
    size: number('Size', 0.56, 0.08, 8, 'ms', 8, {
      digits: 2,
      log: true,
      hint: 'Longer hits sound softer'
    }),
    seed: number('Seed', 1, 1, 999, '', 0, { step: 1 }),
    ...sourceLevel(90)
  },
  comb: {
    on: toggle,
    ...resonatorPitch,
    feedback: {
      ...percent('Feedback', 45),
      detents: [0],
      digits: 2,
      fineEnds: true,
      hint: 'Reverse the loop below zero · Enter % or ms'
    },
    even: { ...option('Even decay'), noteOnly: true, hint: 'Keep the same ring time across keys' },
    damp: { ...range('Damp', 34), hint: 'Fade high frequencies with every repeat' },
    stretch: { ...range('Stretch', 0), hint: 'Spread the overtones while keeping the first resonance in tune' },
    loopDrive,
    tap: { ...percent('Tap', 75), detents: [0], hint: 'Add or subtract a delayed copy' },
    ratio: pitchRatio('Spacing', 3, 'Notch spacing relative to pitch'),
    mix: range('Mix', 100)
  },
  mesh: {
    on: toggle,
    ...resonatorPitch,
    ratioB: meshRatio('B', 1.41),
    ratioC: meshRatio('C', 2.09),
    ratioD: meshRatio('D', 2.73),
    ...Object.fromEntries(
      meshLines.map(({ pickup, name }) => [
        pickup,
        number(name + ' pickup', 100, 0, 200, '%', 100, {
          digits: 1,
          detents: [100],
          hint: 'Level of ' + name + ' · All four lines keep ringing'
        })
      ])
    ),
    coupling: { ...range('Couple', 65), hint: 'Share energy between the four lines' },
    decay: { ...time('Ring', 600, 8000, 40), hint: 'Time for low tones to fade 60 dB' },
    damp: wireControls.damp,
    loopDrive,
    mix: range('Mix', 78)
  },
  wrap: {
    ...oscillator,
    width: { ...oscillator.width, initial: 0 },
    turns: number('Drive', 1.4, 1, 5, '×', 4, {
      digits: 3,
      detents: [2, 3, 4],
      hint: 'Push the triangle through the edge of the wave'
    }),
    symmetry: number('Rise', 50, 5, 95, '%', 90, {
      digits: 1,
      detents: [50],
      hint: 'Position of the triangle peak'
    }),
    fold: {
      ...blendStops('Edge', 0, ['Wrap', 'Gap', 'Fold']),
      hint: 'Wrap around, leave a gap or fold back at each edge'
    },
    core: { ...range('Core'), hint: 'Mix the original triangle back in' },
    ...peakControls,
    ...stackControls
  },
  fmo: {
    ...oscillator,
    width: { ...oscillator.width, initial: 0 },
    feedback: { ...range('Feedback', 45), hint: 'Feed the selected harmonic back into phase' },
    harmonic: number('Harmonic', 1, 1, 8, '×', 7, {
      digits: 2,
      detents: [2, 3, 4, 5, 6, 7],
      hint: '1 for a full buzz, 2 for odd harmonics, higher for wider gaps'
    }),
    core: { ...range('Root', 100), hint: 'Lower the fundamental to isolate the overtones' },
    ...peakControls,
    ...stackControls
  },
  cascade: {
    ...ladderPorts,
    trim: filterTrim(),
    cells: { ...range('Slew', 65), hint: 'Soften fast edges inside the cascade' }
  }
}
const labels = {
  bank: 'Partials',
  take: 'Sample',
  osc: 'Oscillator',
  wave: 'Harmonics',
  table: 'Wavetable',
  noise: 'Noise',
  receive: 'Receive',
  soundboard: 'Soundboard',
  dust: 'Dust',
  contact: 'Contact',
  field: 'Noise field',
  pulse: 'Pulse train',
  formant: 'Formant',
  wrap: 'Wrap',
  fmo: 'Operator',
  filter: 'Filter',
  ladder: 'Ladder',
  sweep: 'Sweep',
  transistor: 'Transistor',
  cascade: 'Cascade',
  diode: 'Diode',
  edge: 'Edge',
  junction: 'Junction',
  rise: 'Rise',
  comb: 'Comb',
  mesh: 'Mesh',
  body: 'Resonator',
  string: 'String',
  drive: 'Drive',
  compressor: 'Compressor',
  eq: 'EQ',
  lift: 'Lift',
  imprint: 'Imprint',
  shifter: 'Frequency Shifter',
  phaser: 'Phaser',
  transpose: 'Pitch Shifter',
  chorus: 'Chorus',
  diffuser: 'Diffuser',
  convolve: 'Convolver',
  room: 'Room',
  parallel: 'Parallel',
  groups: 'Groups',
  feed: 'Send',
  wire: 'Connection',
  lane: 'Path',
  amp: 'Amplitude',
  env: 'Envelope',
  contour: 'Contour',
  lfo: 'LFO',
  map: 'Map',
  variation: 'Variation',
  combine: 'Combine',
  echo: 'Delay',
  trails: 'Trails',
  main: 'Output',
  macro: 'Macro',
  repeat: 'Repeat',
  event: 'Strike',
  route: 'Modulation',
  transport: 'Loop',
  follower: 'Follower',
  slew: 'Smooth',
  hold: 'Sample & Hold',
  steps: 'Steps',
  bow: 'Bow',
  snare: 'Wires'
}
const envelopes = ['env', 'contour']
const timedProcessors = ['slew', 'hold']
const motionProcessors = [...timedProcessors, 'steps']
const modulators = [
  ...envelopes,
  'lfo',
  'map',
  'follower',
  'variation',
  'combine',
  ...motionProcessors,
  'macro',
  'repeat'
]
const motionTargets = [...envelopes, 'combine', ...motionProcessors]
const motionOutputs = {
  compressor: { name: 'Gain reduction', color: 'gold' }
}
const bipolarSources = ['lfo', 'variation', 'combine']
const fixed = [
  ['velocity', 'Velocity', 'gold'],
  ['key', 'Key', 'lime'],
  ['random', 'Random', 'pink'],
  ['pressure', 'Pressure', 'blue'],
  ['wheel', 'Wheel', 'violet'],
  ['damp', 'Damp', 'green'],
  ['stackIndex', 'Stack position', 'lime']
].map(([id, name, color]) => ({ id, name, color, kind: 'input' }))
const oscillators = ['osc', 'table', 'wave', 'pulse', 'formant', 'wrap', 'fmo']
// These sources supply a signal without a pitch reference or cycle clock.
const liveSources = ['receive', 'soundboard']
export const impactSources = ['contact', 'dust']
export const isImpactSource = (m) => impactSources.includes(m?.kind)
const audioDrivers = ['bow', 'noise', 'field', ...impactSources, 'take', 'bank', ...liveSources]
const synths = [...oscillators, ...audioDrivers]
const peakBand = ['Rest', 'Peak']
export const sourceBands = {
  wave: ['Low', 'High'],
  bank: ['Rest', 'Group'],
  table: ['Rest', 'Group'],
  osc: peakBand,
  pulse: peakBand,
  wrap: peakBand,
  fmo: peakBand
}
export const hasPeakBand = (kind) => sourceBands[kind] === peakBand
// The root keeps the oscillator pitch. The same pair keeps its edits as
// voices join on either side, even when the centre drops out.
const stackVoices = Array.from({ length: stackControls.unison.max + 1 }, (_, slot) => ({
  slot,
  name: slot ? 'Voice ' + slot : 'Root',
  tune: slot ? 'stackTune' + slot : null,
  level: 'stackLevel' + slot,
  lean: 'stackLean' + slot,
  starts: {
    main: 'waveStart' + slot,
    side: 'doubleStart' + slot,
    sub: 'divideStart' + slot
  }
}))
const stackTunes = stackVoices.slice(1).map((voice) => voice.tune)
const stackFields = stackVoices.flatMap(({ tune, level, lean, starts }) =>
  [tune, level, lean, ...Object.values(starts)].filter(Boolean)
)
for (const { name, tune } of stackVoices) {
  if (!tune) continue
  const pitch = transpose(name, 24)
  for (const kind of oscillators) defs[kind][tune] = pitch
}

Object.assign(defs.table, pullControls, {
  combStep: number('Interval', 2, 2, 32, '×', 8, {
    digits: 2,
    log: true,
    stops: Array.from({ length: 31 }, (_, i) => i + 2),
    hint: 'Distance between comb teeth in harmonics'
  })
})

function clockStart(name, initial = 0) {
  return number(name, initial, 0, 100, '%', 0, {
    digits: 2,
    detents: [0, 25, 50, 75, 100],
    hint: 'Starting phase on the next reset',
    atStart: true
  })
}

for (const { name, level, lean, starts } of stackVoices) {
  const mix = {
    [level]: { ...range(name + ' level', 100), hint: 'Level within the stack' },
    [lean]: {
      ...percent(name + ' lean'),
      hint: 'Move left or right within the stereo spread'
    }
  }
  for (const kind of oscillators) Object.assign(defs[kind], mix)
  const clocks = {
    [starts.main]: clockStart(name + ' start'),
    [starts.side]: clockStart(name + ' double start', 13)
  }
  for (const kind of oscillators) Object.assign(defs[kind], clocks)
  defs.osc[starts.sub] = clockStart(name + ' divide start')
}

const ladderKinds = Object.keys(defs).filter((kind) => defs[kind].poles === ladderPorts.poles)
const bassFocus = { ...range('Boost range'), hint: 'Full range to lows only' }
for (const kind of ladderKinds) defs[kind].bassFocus = bassFocus
for (const kind of synths) defs[kind].invert = defs.lane.invert
defs.osc.pulsePhase = number('Pulse phase', 0, -180, 180, '°', 180, {
  digits: 1,
  detents: [0],
  hint: 'Rotate the added pulse'
})

const kinds = Object.keys(defs)
const fields = Object.fromEntries(kinds.map((kind) => [kind, Object.keys(defs[kind])]))
// route depth has its own range at each destination.
fields.route.push('amount')

// Host lanes need a fixed range and a stable destination throughout a gesture.
// Pattern data, keyboard zones and the shape of a grid belong to the editor.
function automatable(kind, key) {
  const field = defs[kind]?.[key]
  if (!field || !(field.max > field.min)) return false
  if (field.atStart || field === hitPattern.hitMask || field === defs.parallel.teeth) return false
  if (['main', 'transport', 'event'].includes(kind)) return false
  if (kind === 'part') return key === 'on'
  if (kind === 'repeat') return !['channel', 'length', 'accentLength'].includes(key)
  return key !== 'slots' || !stepSources.includes(kind)
}

const bandEdges = [
  0, 320, 480, 640, 960, 1280, 1840, 2480, 3280, 4240, 5360, 6560, 8000, 9680, 11680, 13920, 16560
]

// these ports were added within version 1. earlier documents use their catalog defaults.
const envelopeBends = ['attackBend', 'ease', 'releaseBend']
const optionalPorts = {
  lfo: ['seed'],
  comb: ['even', 'stretch', 'loopDrive'],
  mesh: [...meshLines.map(({ pickup }) => pickup), 'loopDrive'],
  event: ['pitch', 'tie'],
  dust: ['sync'],
  chorus: ['sync'],
  wire: Object.keys(syncControls),
  part: ['velLow', 'velHigh', 'keyLow', 'keyHigh', 'fade', 'keyFade', 'keyRole', 'stack'],
  pad: ['altMax', 'cutAt', 'restrike', 'cutTime'],
  main: ['floor', 'restrike', 'cutAt', 'glideSnap'],
  amp: ['duration', 'pitch', 'stackDetune', 'stackPan', 'velocityOut', ...envelopeBends],
  env: ['clock', ...envelopeBends],
  contour: ['sync', 'lift', 'seek', 'threshold', 'gap', ...hitFields],
  receive: ['clock', 'size', 'wait', 'root', 'track'],
  contact: ['spacing', 'texture', 'clock', 'seek', 'direction'],
  hold: ['gap', ...hitFields, 'input', 'swing'],
  combine: ['mix'],
  steps: ['clock', ...hitFields, 'order', 'threshold', 'gap', 'shift', 'division', 'swing'],
  imprint: ['morph', ...imprintBands.map((b) => b.to)],
  follower: ['type', 'window'],
  parallel: ['type', ...new Set(splitInputs.flatMap((d) => d.controls ?? []))],
  lane: ['input', 'invert', 'pan', 'stereo'],
  room: [
    'bloom',
    'motion',
    'position',
    'distance',
    'balance',
    'bassTime',
    'bassFreq',
    'dampFreq',
    'wallSpan',
    'ceiling',
    ...surfaceFields
  ],
  take: ['seek', ...grainFields, 'orbitSpan'],
  route: ['follow'],
  repeat: ['channel', 'playback'],
  osc: [
    'restart',
    ...Object.keys(stackControls),
    'pulseMix',
    'duty',
    'subTurns',
    'subWave',
    'charge',
    ...Object.keys(waveSpread),
    'pulsePhase'
  ],
  pulse: ['restart', 'ratio', ...Object.keys(stackControls)],
  wave: ['restart', 'ratio', 'low', ...Object.keys(stackControls)],
  formant: ['weight'],
  wrap: [],
  fmo: [],
  table: [
    'restart',
    'spacing',
    'wander',
    'wanderRate',
    'weight',
    'row',
    'spreadX',
    'spreadY',
    ...Object.keys(tableTravel),
    'odd',
    ...Object.values(groupPath),
    ...Object.keys(warpControls),
    ...Object.keys(pullControls),
    'combStep'
  ],
  string: ['stiffness'],
  drive: ['tilt', ...driveHarmonics],
  body: [
    ...Object.keys(bridgeControls),
    ...Object.keys(touchControls),
    ...Object.keys(strikeControls),
    ...Object.keys(airControls)
  ],
  filter: ['trim', ...Object.keys(vowelControls)],
  edge: ['load', 'bias'],
  transistor: ['feedback', 'bias'],
  field: ['sync', 'ridges'],
  bank: ['sync', ...Object.keys(bandControls), 'stagger', 'firstPan', 'lastPan', ...Object.keys(airControls)],
  echo: ['sync', 'type', ...tapFields]
}

for (const [kind, fields] of Object.entries(defs)) {
  if (fields.peakGain) optionalPorts[kind].push(...Object.keys(peakControls))
}

for (const kind of filterEngines) optionalPorts[kind] = [...(optionalPorts[kind] ?? []), 'fm']
for (const kind of ladderKinds) optionalPorts[kind].push('bassFocus')

const limits = {
  serial: 999_999_999,
  keyStart: 24,
  keySpan: 72,
  inputTap: 0x10000, // outside module outputs and the 16 contact bits
  strands: 8,
  repeatSteps,
  repeatShift: strikePitch.max,
  repeatOffset: defs.event.offset.max,
  fileBytes: 64_000_000,
  name: 80,
  views: 64,
  viewFields: 256,
  recordingSeconds: 12,
  recentSeconds: 6,
  minRate: 8000,
  maxRate: 192000,
  ports: Math.max(...Object.values(fields).map((f) => f.length)),
  harmonics: defs.wave.split.max,
  cycleSamples: 256,
  tableMinSamples: 64,
  tableSamples: 2048,
  tableFrames: 256,
  contacts: hitCount,
  unison: defs.osc.unison.max,
  modes: 8,
  modeCents: 1200,
  modeShorten: 16,
  modeLengthen: 4,
  parts: 64,
  pads: 32,
  chain: 32,
  bus: 24,
  modulators: 96,
  macroSlots: 8,
  heldKeys: 256,
  routes: 512,
  stepsPerWhole: 16,
  patternSteps: 128,
  events: 512,
  partials: partialLimit,
  partialRing: 16000,
  frames: 32,
  partStack: defs.part.stack.max,
  voices: defs.main.voices.max
}

// each selected contact contributes one bit to both the monitor and the waveform.
export const contactMask = (indices) => indices.reduce((bits, i) => bits | (1 << i), 0)

// frame numbers start at one. spectrum probes carry a pitch ratio
// above the range occupied by input taps and contact masks.
const dividedTap = limits.tableFrames + 5 + limits.unison
export const sourceTaps = {
  cycle: limits.tableFrames + 1,
  band: limits.tableFrames + 2,
  rest: limits.tableFrames + 3,
  member: limits.tableFrames + 4,
  divided: dividedTap,
  harmonic: dividedTap + 1,
  pulse: dividedTap + 1 + limits.harmonics,
  peak: limits.inputTap + 1,
  peakSteps: 4096
}

// saved files use names. the renderer reserves ids above the editor's serial range.
const inputs = fixed.map((m) => m.id)
const nodeIds = Object.fromEntries(
  [...inputs, 'main', 'loop'].map((id, i) => [id, limits.serial + 2 + i])
)
// A drawing is one editable value. The arrays are large enough that it
// matters whether a stroke inherits the current drawing or owns a copy.
const recordingShape = { key: 'asset', name: 'Recording' }
const shapes = {
  contour: { key: 'line', name: 'Contour' },
  repeat: { key: 'grid', name: 'Steps' },
  wave: { key: 'frames', name: 'Harmonic frames' },
  table: { key: 'cycles', name: 'Wavetable', editor: 'Edit frames' },
  bank: { key: 'partials', name: 'Partial bank', editor: 'Edit partials' },
  take: { ...recordingShape, editor: 'Edit sample' },
  convolve: recordingShape,
  field: { key: 'points', name: 'Noise field' },
  contact: { key: 'contacts', name: 'Contact', editor: 'Edit contacts' },
  body: { key: 'modes', name: 'Modes' }
}

export const memberFields = {}
for (const kind of oscillators) {
  memberFields[kind] = stackFields.filter((key) => defs[kind][key])
  optionalPorts[kind].push('offsetHz', ...memberFields[kind])
}
for (const kind of synths) optionalPorts[kind] = [...(optionalPorts[kind] ?? []), 'pan', 'invert']
const voiceEffects = [
  ...filterEngines, 'comb', 'mesh', 'body', 'string', 'snare', 'drive', 'eq', 'phaser', 'shifter'
]
const feedbackPaths = { echo: 'Repeats', trails: 'Repeats', room: 'Tail' }
// The order within each effect is also the monitor outlet number, starting at 1.
const stereoTaps = {
  shifter: ['wet'],
  transpose: ['wet'],
  compressor: ['wet', 'detector'],
  lift: ['wet', 'low', 'mid', 'high'],
  imprint: ['wet', 'detector'],
  chorus: ['wet'],
  diffuser: ['wet'],
  convolve: ['wet'],
  ...Object.fromEntries(
    Object.entries(feedbackPaths).map(([kind, name]) => [kind, ['wet', name.toLowerCase()]])
  )
}
const stereoEffects = Object.keys(stereoTaps)
export const mixInputs = ['part', 'pad', 'main']
export const detectorEffects = stereoEffects.filter((kind) => stereoTaps[kind].includes('detector'))
export const roomReturns = ['early', 'late']
export const menuTaps = {
  ...stereoTaps,
  comb: ['wet', 'before tap'],
  mesh: ['wet', ...meshLines.map(({ tap }) => tap)],
  room: [...stereoTaps.room, ...roomReturns],
  phaser: ['wet'],
  snare: ['wet'],
  eq: ['wet', ...eqBands.map((_, i) => 'band ' + (i + 1))]
}
// Individual taps and bands are heard directly in the drawing.
const effectTaps = {
  ...menuTaps,
  parallel: ['split 1', 'split 2'],
  room: [...menuTaps.room, ...roomSurfaces.map(({ tap }) => tap)],
  snare: [...menuTaps.snare, ...Array.from({ length: limits.strands }, (_, i) => 'wire ' + (i + 1))],
  trails: [...menuTaps.trails, ...trailBands.map(({ name }) => name.toLowerCase())],
  echo: [...menuTaps.echo, ...delayTaps.map(({ name }) => name.toLowerCase())]
}
// modulation takes the centre channel before level and pan.
export const modEffects = voiceEffects.filter((kind) => !stereoEffects.includes(kind))
const sharedEffects = stereoEffects.filter((kind) => !voiceEffects.includes(kind))
const effects = [...voiceEffects, ...sharedEffects]
const effectsFor = (part) => (part ? voiceEffects : effects)
// Reusing a definition object declares a common parameter. Identical
// spellings alone (two unrelated "type" choices, for instance) don't.
function carries(a, b, key) {
  const first = defs[a]?.[key],
    last = defs[b]?.[key]
  if (!first || !last) return false
  if (first === last) return true
  if (key === 'level') return synths.includes(a) && synths.includes(b)
  if (key === 'width') return oscillators.includes(a) && oscillators.includes(b)
  if (key === 'mix') return effects.includes(a) && effects.includes(b)
  return false
}
const isOscillator = (m) => oscillators.includes(m?.kind)
const isAudioDriver = (m) => audioDrivers.includes(m?.kind)
const canDrive = (m, mode) =>
  isOscillator(m) || (isAudioDriver(m) && (mode == null || !!audioLinks[mode]?.samples))
const colors = ['red', 'blue', 'green', 'violet', 'gold', 'pink', 'lime']
const routeScale = responseRange(true)
const depthScales = { st: 0.25, ms: 0.5 }
function routeDepth(t) {
  const unit = t.logPitch ? 'st' : (t.depthUnit ?? t.unit)
  return number('Depth', 0, -t.span, t.span, unit, 0, {
    centerScale: t.depthScale ?? depthScales[unit] ?? t.centerScale ?? t.span / 10,
    digits: t.span > 100 ? 1 : Math.max(2, t.digits ?? 0)
  })
}

export {
  nodeIds,
  kinds,
  fields,
  automatable,
  bandEdges,
  contactPoint,
  optionalPorts,
  strikePitch,
  contourClocks,
  contourModes,
  inputContour,
  songContour,
  scanMode,
  triggerMode,
  triggersContour,
  drivenContour,
  scansContour,
  referenceBpm,
  echoLimit,
  echoOffset,
  noteLengths,
  lfoRates,
  repeatRates,
  repeatStarts,
  repeatOrder,
  limits,
  oscillators,
  audioDrivers,
  liveSources,
  waveStops,
  phaseModes,
  lfoClocks,
  lfoShapes,
  variationModes,
  keyRoles,
  stepCells,
  stepSources,
  eqBands,
  eqShapes,
  tableModes,
  tableTravel,
  groupPath,
  followScan,
  tuning,
  oscillator,
  stackControls,
  stackTunes,
  stackVoices,
  stackFields,
  waveSpread,
  peakControls,
  warpControls,
  pullControls,
  strikeControls,
  touchControls,
  bridgeControls,
  audioLinks,
  routeScale,
  routeDepth,
  defs,
  shapes,
  labels,
  colors,
  synths,
  modulators,
  motionTargets,
  motionProcessors,
  timedProcessors,
  motionOutputs,
  bipolarSources,
  operations,
  envelopes,
  effects,
  effectsFor,
  mixers,
  stereoEffects,
  effectTaps,
  feedbackPaths,
  sharedEffects,
  filterEngines,
  ladderKinds,
  ratioStops,
  ringingFilters,
  resonanceOnset,
  carries,
  isOscillator,
  isAudioDriver,
  canDrive,
  fixed
}
