import {
  audioLinks,
  blendOperation,
  routeModes,
  syncControls,
  canDrive,
  isOscillator,
  delayTaps,
  surfaceFields,
  tapKeys,
  tapParams,
  motionProcessors,
  drivenContour,
  scansContour,
  triggerPort,
  clockedSteps,
  readsBeat,
  readsHits,
  holdsStrength,
  isImpactSource,
  hitClocks,
  defs,
  splitInputs,
  driveHarmonics,
  chebyshevDrive,
  stackControls,
  waveSpread,
  waveStops,
  tableTravel,
  grainFields,
  hitFields,
  grainRead,
  hitLaunch,
  orbitRead,
  vowelType,
  vowelControls,
  followScan,
  stepCells,
  stepSources
} from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { groupOf } from './tone_group.js'
import { chain } from './chain.js'
import { isGroupControl, mainKey, pathFor, mainPath } from './scans.js'
import { connected, wiresFrom } from './oscillators.js'
import { inStack, stackField } from './stack.js'
import { bipolar, motionSource, signalChain } from './patch.js'

// keep assignments when the destination temporarily leaves the signal path.
export function requires(s, m, key) {
  if (m.kind === 'combine' && key === 'mix' && s.val(m, 'operation') !== blendOperation)
    return defs.combine.operation.options[blendOperation]
  if (
    m.kind === 'amp' &&
    key === 'velocityOut' &&
    signalChain(s.owners.get(m.id)).at(-1)?.kind === 'amp'
  )
    return 'Effect after Amp'
  if (m.kind === 'receive' && ['size', 'wait', 'root', 'track'].includes(key) && !s.val(m, 'clock'))
    return 'Hold or Reverse'
  if (m.kind === 'contact') {
    const points = s.val(m, 'contacts')
    const rake = s.val(m, 'clock') === 1
    if (key === 'spacing' && rake) return 'Timed contacts'
    if ((key === 'seek' || key === 'direction') && !rake) return 'Rake'
    if ((key === 'texture' || key === 'seed') && !points.some((p) => p.width)) return 'Noise band'
    if (key === 'spacing' && !points.some((p) => p.at)) return 'Delayed contact'
  }
  if (m.kind === 'wire' && Object.hasOwn(syncControls, key) && !audioLinks[s.val(m, 'link')].clock)
    return 'Sync'
  if (m.kind === 'echo' && key === 'tapAfter' && !m.fx.length) return 'Repeats FX'
  if (m.kind === 'bank') {
    const { points, group } = s.val(m, 'partials')
    if (key === 'stagger' && points.length < 2) return 'Two frames'
    if (key === 'firstPan' && !group.includes(1)) return 'Group'
    if (key === 'lastPan' && group.indexOf(1) === group.lastIndexOf(1)) return 'Two in group'
  }
  if (m.kind === 'drive' && driveHarmonics.includes(key) && s.val(m, 'type') !== chebyshevDrive)
    return defs.drive.type.options[chebyshevDrive]
  if (m.kind === 'parallel') {
    const has = (d) => d.controls?.includes(key)
    if (!has(splitInputs[s.val(m, 'type')])) return splitInputs.find(has)?.name
  }
  if (hitClocks[m.kind] && ['threshold', 'gap', 'trigger'].includes(key) && !triggerPort(m))
    return 'Trigger'
  if (hitClocks[m.kind] && (key === 'division' || key === 'swing') && !readsBeat(m))
    return 'Beat'
  if (m.kind === 'contour') {
    if (key === 'seek' && !scansContour(m) && !triggerPort(m)) return 'Scan or Trigger'
    if (key === 'time' && scansContour(m)) return 'Travel'
    if (key === 'r' && (drivenContour(m) || m.lift)) return 'Release'
  }
  if (m.kind === 'hold') {
    if (key === 'input' && !readsHits(m)) return 'Hits'
    if (key === 'level' && holdsStrength(m)) return 'Input'
  }
  if (m.kind === 'take') {
    const clock = s.val(m, 'clock')
    if (key === 'seek' && clock !== grainRead && clock !== orbitRead) return 'Grains or Orbit'
    if (key === 'orbitSpan' && clock !== orbitRead) return 'Orbit'
    if (grainFields.includes(key) && clock !== grainRead) return 'Grains'
    const gate = s.val(m, 'gate')
    if (key === 'density' && gate) return 'Cloud'
    if (key === 'skew' && !gate) return 'At strike, Trigger or Hits'
    if (key === 'speed' && gate === 2) return 'Cloud, Trigger or Hits'
    if (key === 'pitchSource') {
      if (gate !== hitLaunch) return 'Hits'
      if (s.byId.get(m.triggerFrom)?.kind !== 'contact') return 'Contact'
    }
    if (['trigger', 'gap', 'threshold'].includes(key) && gate !== 1) return 'Trigger'
    if (key === 'fade' && clock === orbitRead) return 'Playback'
  }
  if (m.kind === 'steps') {
    if (key === 'shift' && !clockedSteps(m)) return 'Hits, Trigger or Beat'
    if (key === 'level' && (readsHits(m) || readsBeat(m))) return 'Input'
    if (key === 'order' && !readsHits(m)) return 'Hits'
  }
  if (hitFields.includes(key) && (m.kind === 'take' || hitClocks[m.kind])) {
    if (m.kind === 'take' ? s.val(m, 'gate') !== hitLaunch : !readsHits(m)) return 'Hits'
    const source = s.byId.get(m.triggerFrom)
    if (key === 'direction' && (source?.kind !== 'contact' || !s.val(source, 'clock'))) return 'Rake'
  }
  if (m.kind === 'filter' && Object.hasOwn(vowelControls, key) && s.val(m, 'type') !== vowelType)
    return 'Vowel'
  if (key === 'fm' && chain.modSource(s.owners.get(m.id), m)) return 'Main path'
  if (m.kind === 'table' && isGroupControl(key) && !s.val(m, 'cycles').group) return 'Group'
  if (defs[m.kind]?.[key]?.noteOnly && !s.owners.has(m.id)) return 'Part'
}

export function available(s, m, key) {
  return !requires(s, m, key)
}

export function usesTap(s, m, tap) {
  if (!tap.at || s.val(m, tap.level)) return true
  return tapParams(tap).some((key) => {
    const id = m.id + '.' + key
    return s.targets.has(id) || s.p.automation?.includes(id)
  })
}

// Only offer the taps and voices in use when adding a destination
// from the strip or routing menu.
export function offered(s, m) {
  const fields = Object.keys(defs[m.kind])
  if (m.kind === 'echo') {
    const active = delayTaps.filter((t) => usesTap(s, m, t)).flatMap(tapParams)
    return fields.filter((key) => !tapKeys.includes(key) || active.includes(key))
  }
  if (!isOscillator(m)) return fields
  const count = s.val(m, 'unison')
  return fields.filter((key) => {
    const member = stackField(key)
    if (member?.clock) return false
    return !member || inStack(count, member.voice.slot)
  })
}

// each operation is monotone in one input while the other is fixed.
// testing the four corners bounds the result, even across negative depths.
function corners(a, b, apply) {
  const values = []
  for (const x of a) for (const y of b) values.push(apply(x, y))
  return [Math.min(...values), Math.max(...values)]
}

export function inputRange(s, m, key, cache = new Map(), moving = false) {
  let low = 0,
    high = 0
  for (const link of s.targets.get(m.id + '.' + key) ?? []) {
    const change = amounts(s, link, cache, moving)
    if (!change) continue
    low += change[0]
    high += change[1]
  }
  // the player clamps after summing every assignment to this input.
  const base = s.val(m, key)
  return [low, high].map((amount) => math.modulate(m.kind, key, base, amount))
}

export function sourceRange(s, m, cache = new Map()) {
  if (!m) return [1, 1]
  if (m.on === 0 || (m.kind === 'follower' && !m.listen)) return [0, 0]
  if (holdsStrength(m)) return isImpactSource(s.byId.get(m.triggerFrom)) ? [0, 1] : [0, 0]
  if (cache.has(m)) return cache.get(m)
  if (m.kind === 'macro') return [m.value * 0.01, m.value * 0.01]
  if (stepSources.includes(m.kind)) {
    const offsets = stepCells.slice(0, m.slots).map((key) => m[key] * 0.01)
    if (readsHits(m) && !isImpactSource(s.byId.get(m.triggerFrom))) return [0, 0]
    if (clockedSteps(m) && !readsBeat(m)) offsets.push(0)
    return [Math.min(...offsets), Math.max(...offsets)]
  }
  if (scansContour(m)) {
    const [lo, hi] = inputRange(s, m, 'seek', cache).map((x) => x * 0.01)
    const range = math.traceContour(m, (sample) => {
      // each segment is monotone, so include only its ends and the input limits.
      const levels = [sample(lo * m.time, Infinity), sample(hi * m.time, Infinity)]
      for (const p of m.line.held) if (p.at > lo && p.at < hi) levels.push(p.level)
      return [Math.min(...levels), Math.max(...levels)]
    })
    cache.set(m, range)
  } else if (motionProcessors.includes(m.kind)) {
    const [low, high] = inputRange(s, m, 'level', cache)
    cache.set(m, [0.01 * Math.min(m.level, low), 0.01 * Math.max(m.level, high)])
  } else if (m.kind === 'combine') {
    const a = inputRange(s, m, 'left', cache)
    const b = inputRange(s, m, 'right', cache)
    const operation = s.val(m, 'operation')
    const bounds = (mix) =>
      corners(a, b, (left, right) => math.combine({ operation, left, right, mix }))
    const [lo, hi] = operation === blendOperation ? inputRange(s, m, 'mix', cache) : [0, 0]
    const range = bounds(lo)
    if (hi !== lo) {
      const end = bounds(hi)
      range[0] = Math.min(range[0], end[0])
      range[1] = Math.max(range[1], end[1])
    }
    cache.set(m, range)
  } else return [bipolar(m) ? -1 : 0, 1]
  return cache.get(m)
}

export function transfer(s, link, { cache, source = s.byId.get(link.from) } = {}) {
  const signed = bipolar(source)
  const [minimum, maximum] = sourceRange(s, motionSource(s.byId.get(link.via)), cache)
  const values = {
    scale: s.val(link, 'scale'),
    curve: s.val(link, 'curve'),
    via: link.via,
    viaAmount: s.val(link, 'viaAmount')
  }
  const full = link.via && { ...values, viaAmount: 100 }
  return {
    minimum,
    maximum,
    signed,
    bipolar: minimum < 0 || signed !== !!(values.scale & routeModes.convert),
    at: (x, via) => math.response(values, x, via, signed),
    atFull: (x, via) => math.response(full, x, via, signed)
  }
}

function amounts(s, link, cache, moving = false) {
  const source = motionSource(s.byId.get(link.from))
  if (!s.val(link, 'on') || source.on === 0) return

  // a dial shows the travel available when turning its assigned macro.
  // inside a combined expression the same macro has a known setting.
  const full = moving && source.kind === 'macro'
  const range = full ? [0, 1] : sourceRange(s, source, cache)
  const { minimum, maximum, at } = transfer(s, link, { cache })
  const amount = s.val(link, 'amount')
  return corners(range, [minimum, maximum], (x, depth) => amount * at(x, depth))
}

// filter frequencies travel in semitones. the same interval is used when
// capturing a gesture and when editing one in the destination's units.
export function interval(d, base, value) {
  return d.logPitch ? 12 * Math.log2(value / base) : value - base
}

// Keep the first gesture audible even when the destination is already at
// its upper limit. Short times and log controls follow the current sound.
export function initialDepth(d, base, sourceKind) {
  // Give a pitch row room for a tune. A continuous sweep starts much closer to unison.
  if (sourceKind === 'steps' && d.unit === 'st' && d.step === 1) {
    const octave = Math.min(12, d.span)
    return base + octave > d.max ? -octave : octave
  }
  let amount
  if (d.excursion) amount = d.excursion(base)
  else if (d.logPitch) amount = 12
  else if (d.unit === 'st') amount = 0.2
  else if (d.unit === 'dB') amount = 3
  else if (d.unit === 'ms') amount = base ? base / 2 : 5
  else if (d.log) amount = base / 4
  else amount = d.span / 10
  amount = Math.min(amount, d.span / 5)
  return interval(d, base, d.max) < amount ? -amount : amount
}

export function reach(s, link) {
  const target = s.byId.get(link.to)
  if (!available(s, target, link.key) || s.val(target, 'on') === 0) return
  const change = amounts(s, link, new Map(), true)
  if (!change) return
  const base = s.val(target, link.key)
  const apply = (a) => math.modulate(target.kind, link.key, base, a)
  return [Math.min(base, apply(change[0])), Math.max(base, apply(change[1]))]
}

export function hasLevel(s, m, key = 'level') {
  if (s.val(m, key)) return true
  const links = s.targets.get(m.id + '.' + key)
  return !!links?.some((l) => reach(s, l)?.some(Boolean))
}

const scanControl = (m, key) =>
  m.kind === 'table' && (isGroupControl(key) || Object.hasOwn(mainPath, key))

const spreadControl = (m, key) => m.kind === 'amp' && (key === 'stackPan' || key === 'stackDetune')

export function hasEarly(s, m) {
  return ['position', 'distance'].some((key) => {
    const id = m.id + '.' + key
    return s.val(m, key) || s.targets.has(id) || s.p.automation?.includes(id)
  })
}

const wallControl = (m, key) =>
  m.kind === 'room' && (key === 'wallSpan' || key === 'ceiling' || surfaceFields.includes(key))

const groupControls = ['gain', 'tune', 'stagger', 'life', 'firstPan', 'lastPan', 'air', 'airWidth']
const grouped = (m, key) =>
  (m.kind === 'bank' && groupControls.includes(key)) ||
  (m.kind === 'body' && (key === 'air' || key === 'airWidth'))

// keep the dials assignable while the group is quiet. a player can wire
// the movement first, then bring up the tone that makes it audible.
function groupUse(s, m, key) {
  const body = m.kind === 'body'
  const drawing = s.val(m, body ? 'modes' : 'partials')
  const group = groupOf(drawing)
  if (!group.includes(1))
    return { idle: true, label: body ? 'Select rings in Air' : 'Select partials in Group' }
  if (!(drawing.points ?? [drawing]).some((p) => p.levels.some((v, i) => v && group[i])))
    return { idle: true, label: 'Group levels are zero' }
  if (key === 'life' && !drawing.rings?.some((t, i) => t && group[i]))
    return { idle: true, label: 'Set Ring on a group member' }
  if (key === 'airWidth' && !hasLevel(s, m, 'air') && !s.p.automation?.includes(m.id + '.air'))
    return { idle: true, label: 'Raise Air' }
}

const wrapControl = (m, key) =>
  m.kind === 'wrap' && (key === 'turns' || key === 'fold' || key === 'core')

function loopReturn(m, key) {
  return m.kind === 'comb' && ['loopDrive', 'stretch', 'damp', 'even'].includes(key)
}

export function tracksUsage(m, key) {
  return (
    spreadControl(m, key) ||
    grouped(m, key) ||
    wallControl(m, key) ||
    loopReturn(m, key) ||
    (m.kind === 'phaser' && key === 'spread') ||
    wrapControl(m, key) ||
    (m.kind === 'fmo' && key === 'harmonic') ||
    (key === 'level' && canDrive(m)) ||
    (m.kind === 'wire' && (key === 'depth' || Object.hasOwn(syncControls, key))) ||
    (isOscillator(m) &&
      (key === 'duty' ||
        key === 'pulsePhase' ||
        key === 'subWave' ||
        key === 'charge' ||
        !!stackField(key) ||
        Object.hasOwn(stackControls, key) ||
        Object.hasOwn(waveSpread, key) ||
        scanControl(m, key)))
  )
}

function audibleLayer(s, m, level, band) {
  return (
    (s.monitor === m.id && s.band === band) ||
    hasLevel(s, m, level) ||
    s.p.automation?.includes(m.id + '.' + level)
  )
}

function usesCharge(s, m) {
  if (audibleLayer(s, m, 'pulseMix', 'pulse')) return true
  const saw = waveStops.indexOf('Saw')
  const pulse = waveStops.indexOf('Pulse')
  const overlap = ([low, high]) => high > saw - 1 && low < pulse + 1
  const cache = new Map()
  const wave = inputRange(s, m, 'shape', cache, true)
  const unison = s.val(m, 'unison')
  if (unison === 1 || !hasLevel(s, m, 'waveSpan')) return overlap(wave)

  // an even stack has no centre. a wide span can make a saw from a sine
  // or leave just a sine and a folded wave around a silent saw.
  const span = inputRange(s, m, 'waveSpan', cache, true)
  return math
    .unison({ kind: m.kind, unison })
    .some(({ lane }) => overlap(corners(wave, span, (base, offset) => base + offset * lane)))
}

function fixed(s, m, key, value) {
  return (
    s.val(m, key) === value &&
    !s.p.automation?.includes(m.id + '.' + key) &&
    inputRange(s, m, key, new Map(), true).every((v) => v === value)
  )
}

export function controlUse(s, m, key) {
  if (grouped(m, key)) return groupUse(s, m, key)
  if (wallControl(m, key) && !hasEarly(s, m)) return { idle: true, label: 'Place the source first' }
  if (spreadControl(m, key) && s.val(s.owners.get(m.id), 'stack') === 1)
    return { idle: true, label: 'One voice' }
  if (m.kind === 'edge' && key === 'bias' && fixed(s, m, 'clip', 0) && fixed(s, m, 'q', 0))
    return { idle: true, label: 'Raise Reso or Clip' }
  if (loopReturn(m, key) && fixed(s, m, 'feedback', 0))
    return { idle: true, label: 'Move Feedback away from zero' }
  if (m.kind === 'phaser' && key === 'spread' && s.val(m, 'notches') === 1)
    return { idle: true, label: 'One notch' }
  if (m.kind === 'wire' && (key === 'depth' || Object.hasOwn(syncControls, key))) {
    if (!m.to) return { idle: true, label: 'No target' }
    const target = s.byId.get(m.to)
    if (!connected(m, s.byId.get(m.from), target)) return { idle: true, label: 'Parked' }
    const mode = audioLinks[s.val(m, 'link')]
    if (Object.hasOwn(syncControls, key)) {
      if (!available(s, m, key)) return { idle: true, label: 'Sync only' }
      if (!hasLevel(s, m, 'depth')) return { idle: true, label: 'Sync depth is zero' }
      return
    }
    return { label: mode.short + ' → ' + target.name }
  }
  if (!canDrive(m)) return
  const outputs = wiresFrom(s.owners.get(m.id), m).filter((w) => connected(w, m, s.byId.get(w.to)))
  if (outputs.length && key === 'level') return { label: 'Direct level' }
  if (!isOscillator(m)) return
  if (key === 'subWave' && !audibleLayer(s, m, 'sub', 'divided'))
    return { idle: true, label: 'Raise Divide' }
  if (m.kind === 'fmo' && key === 'harmonic' && fixed(s, m, 'feedback', 0))
    return { idle: true, label: 'Raise Feedback' }
  if (wrapControl(m, key)) {
    if (key !== 'core' && fixed(s, m, 'core', 100)) return { idle: true, label: 'Lower Core' }
    if (key !== 'turns' && fixed(s, m, 'turns', 1)) return { idle: true, label: 'Raise Drive' }
  }
  if (key === 'charge' && !usesCharge(s, m))
    return { idle: true, label: 'Use Saw, Pulse or the added pulse' }
  if ((key === 'duty' || key === 'pulsePhase') && !audibleLayer(s, m, 'pulseMix', 'pulse'))
    return { idle: true, label: 'Pulse is at zero' }
  if (scanControl(m, key)) {
    const group = isGroupControl(key)
    const path = mainKey(key)
    const clock = s.val(m, pathFor(key).clock)
    if (group && !s.val(m, 'cycles').group) return { idle: true, label: 'No harmonic group' }
    if (path === 'clock') return
    if (clock === followScan) return { idle: true, label: 'Follows main scan' }
    if (path === 'spreadX' || path === 'spreadY') {
      if (s.val(m, 'unison') === 1) return { idle: true, label: 'One voice' }
      return
    }
    if (!Object.hasOwn(tableTravel, path) || path === 'reverse') return
    if (clock === 3) return { idle: true, label: 'Scan is manual' }
    if (path === 'fade' && clock !== 1) return { idle: true, label: 'Loop only' }
  }
  const member = stackField(key)
  if (!member && !Object.hasOwn(stackControls, key) && !Object.hasOwn(waveSpread, key)) return
  if (member?.clock) {
    if (s.val(m, 'restart')) return { idle: true, label: 'Use Reset' }
    if (!member.voice.slot && s.val(m, 'unison') === 1) return
  }
  if (member && !inStack(s.val(m, 'unison'), member.voice.slot))
    return { idle: true, label: 'Outside current stack' }
  if (member?.row === 'lean' && !hasLevel(s, m, 'stereo'))
    return { idle: true, label: 'Stereo is closed' }
  if (key === 'wander') return
  if (key === 'wanderRate') {
    if (!s.val(m, 'wander') && !s.targets.has(m.id + '.wander'))
      return { idle: true, label: 'Wander is off' }
    return
  }
  const voices = s.val(m, 'unison')
  if (key !== 'unison' && voices === 1) return { idle: true, label: 'One voice' }
  if (key === 'weight' && voices < 3) return { idle: true, label: 'Needs 3+ voices' }
  if (key === 'spacing' && voices < 4) return { idle: true, label: 'Needs 4+ voices' }
  const clock = outputs.every((w) => audioLinks[s.val(w, 'link')].clock)
  if (outputs.length && (clock || key === 'stereo' || member?.row === 'lean')) {
    const audible = hasLevel(s, m)
    return {
      idle: !audible,
      label: audible ? 'Direct only' : clock ? 'Sync uses centre pitch' : 'Direct is off'
    }
  }
}
