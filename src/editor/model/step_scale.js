import { Parameter } from '../fabric/parameter.js'
import { math } from '../../host/wasm/module.js'
import { defs, oscillator, stepCells } from '../../knf/patch/catalog.js'
import { interval, transfer } from './assignment.js'
import { barPitches, barPositions } from './bar_position.js'
import { blendScale } from './blend.js'
import { clamp, spec } from './patch.js'
import { fitPhrase, stepRun, tuningScales } from './scales.js'

// The source is shared. Express the effect of this route alone, without
// baking in other movements or rewriting an offset when a limit clips it.
export function stepScale(s, link, source) {
  const m = s.byId.get(link.to)
  const d = spec(s.p, m, link.key)
  const target = s.param(m, link.key)
  const base = target.value
  const amount = s.val(link, 'amount')
  if (!amount) return { idle: 'Zero depth' }

  // A fixed Via has a known gain. Trim before a moving Via so the steps
  // stay still under the pointer, even when the source scales itself.
  const { minimum, maximum, signed, at } = transfer(s, link, { source })
  const beforeVia =
    !!link.via && !!s.val(link, 'viaAmount') && (minimum !== maximum || link.via === link.from)
  const via = beforeVia ? 1 : maximum
  const request = (raw) => amount * at(raw / 100, via)
  const start = signed ? -100 : 0
  const first = request(start)
  const last = request(100)
  if (first === last) return { idle: 'Via at zero' }

  // Give the entire drawable height to the reachable interval. It can
  // be one-sided or asymmetric near an end stop.
  const low = Math.max(Math.min(first, last), interval(d, base, d.min))
  const high = Math.min(Math.max(first, last), interval(d, base, d.max))
  if (low >= high) return { idle: target.name + ' at limit' }
  const height = high - low
  const position = (v) => ((v - low) / height) * 200 - 100
  const zero = position(0)
  // A control rounds its position. Keep an off-centre reset exactly neutral.
  const offset = (y) => (Math.abs(y - zero) < 1e-10 ? 0 : ((y - zero) / 200) * height)
  const value = (y) => math.modulate(m.kind, link.key, base, offset(y))
  const read = (raw) => position(request(raw))

  // Negating the bend inverts it. The two endpoints retain the polarity,
  // depth and Via gain, including for a unipolar or inverted connection.
  const peak = Math.max(Math.abs(first), Math.abs(last))
  const inverse = { curve: -s.val(link, 'curve') }
  function write(y) {
    const linear = math.response(inverse, offset(y) / peak) * peak
    return start + ((linear - first) / (last - first)) * (100 - start)
  }

  const pitches = d === defs.body.position && barPitches(s, m)
  const bars = pitches && barPositions(pitches, base + low, base + high)
  const ratio = d === oscillator.ratio
  const blend = d.crossfade && blendScale(s, m, position(50 - base))
  const absolute = d.logPitch || ratio || bars || blend
  function parse(text, current = zero) {
    if (bars) {
      const v = bars.parse(text, value(current))
      if (v !== undefined) return position(v - base)
    }
    const n = absolute ? interval(d, base, target.parse(text)) : s.param(link, 'amount').parse(text)
    return position(n)
  }
  function format(y, showResult = false) {
    if (bars) {
      const v = value(y)
      return bars.name(v) + (showResult ? ' · ' + target.format(v, true) : '')
    }
    if (blend && showResult) return blend.describe(value(y))
    if (absolute) return target.format(value(y))
    const n = offset(y)
    const trim = (n > 0 ? '+' : '') + s.param(link, 'amount').format(n)
    return showResult && base ? trim + ' → ' + target.format(value(y), true) : trim
  }
  const notes = d.unit === 'st' && height >= 2
  const stops = ratio
    ? d.stops.map((v) => position(v - base)).filter((y) => Math.abs(y) <= 100)
    : []
  function snap(y) {
    if (bars) return bars.stops.length === 1 ? y : position(bars.snap(value(y)) - base)
    if (Math.abs(y) >= 100) return y
    if (notes) return position(Math.round(offset(y)))
    if (stops.length < 3) return y
    return stops.reduce((a, b) => (Math.abs(a - y) <= Math.abs(b - y) ? a : b))
  }

  function runs(count, phrases = []) {
    const raw = (step) => clamp(write(position(step)), start, 100)
    if (bars)
      return bars.runs(count, phrases).map(({ name, steps, positions }) => ({
        name,
        steps,
        raw: positions.map((v) => raw(v - base))
      }))
    const rows = []
    if (!notes && !d.logPitch) return rows
    function add(name, steps) {
      if (!steps || steps.every((step) => step === steps[0])) return
      if (rows.some((row) => String(steps) === String(row.steps))) return
      rows.push({ name, steps, raw: steps.map(raw) })
    }
    const bounds = Array(count).fill([low, high])
    for (const { name, pitches } of phrases) add(name, fitPhrase(pitches, bounds))
    for (const [name, intervals] of tuningScales(s, m))
      add(name, stepRun(intervals, count, low, high))
    return rows
  }
  return {
    read,
    write,
    format,
    parse,
    value,
    zero,
    beforeVia,
    snap,
    draw: blend ? blend.snap : snap,
    runs,
    blend,
    compact: blend ? (y) => target.compact(value(y)) : format,
    bars: bars ? m : undefined,
    stops: bars && bars.stops.length > 1 ? bars.stops.map((v) => position(v - base)) : undefined,
    semitones: bars
      ? (raw) => bars.pitch(base + request(raw))
      : notes
        ? (raw) => clamp(request(raw), low, high)
        : null,
    intervals: !!bars || notes || ratio
  }
}

// Copy the visible heights. A negative depth can turn an ascending source
// into a descending phrase, and a second instrument has its own curve.
export function stepShape(m, scale) {
  const offsets = stepCells.slice(0, m.slots).map((key) => m[key])
  const { min, max } = defs[m.kind][stepCells[0]]
  const read = scale?.read ?? ((v) => (200 * (v - min)) / (max - min) - 100)
  return {
    name: m.name,
    heights: offsets.map((v) => clamp(read(v), -100, 100)),
    pitches: scale?.semitones && offsets.map(scale.semitones)
  }
}

export function fitShape(kind, { heights }, scale) {
  const values = { slots: heights.length }
  for (const [i, y] of heights.entries()) {
    const key = stepCells[i]
    const { min, max } = defs[kind][key]
    const raw = scale
      ? scale.write(clamp(scale.snap(y), -100, 100))
      : min + ((max - min) * (y + 100)) / 200
    values[key] = clamp(raw, min, max)
  }
  return values
}

// Seed only fresh rows. A reused source keeps its drawing, even when it
// already drives another body. Use the same ruler as the finished edit.
export function startSteps(s, row, link) {
  if (row.kind !== 'steps' || link.key !== 'position') return
  const scale = stepScale(s, link, row)
  if (!scale.stops) return
  const stops = scale.stops.map(scale.write).sort((a, b) => a - b)
  const hand = s.byId.get(row.triggerFrom)
  const count = hand?.kind === 'contact' && s.val(hand, 'contacts').length
  row.slots = count > 1 ? Math.min(count, stepCells.length) : stops.length
  if (count) row.order = 1
  const span = Math.min(stops.length, row.slots) - 1
  for (let i = 0; i < row.slots; i++) {
    const at = Math.round(((i % stops.length) * (stops.length - 1)) / span)
    row[stepCells[i]] = clamp(stops[at], 0, 100)
  }
}

// A row and a single-voice dial edit the same offset in destination units.
// Hold the underlying gesture open so a continuous drag stays one undo.
export function stepParameter(s, link, key, scale, describe) {
  const source = s.byId.get(link.from)
  const raw = s.param(source, key)
  const target = s.param(s.byId.get(link.to), link.key)
  const p = new Parameter({
    name: target.name + ' · ' + raw.name,
    min: -100,
    max: 100,
    format: (v) => scale()?.format?.(v) ?? '',
    compact: (v) => scale()?.compact?.(v) ?? '',
    parse: (text) => scale().parse?.(text, p.value),
    change: () => raw.end(),
    settle: () => raw.end(true)
  })
  p.onValue((q, external) => {
    if (external || scale().idle) return
    if (q.editing) raw.begin()
    raw.set(scale().write(q.value))
    describe(q)
  })
  return p
}
