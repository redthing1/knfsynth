import { defs, grainRead, orbitRead, shapes } from '../../knf/patch/catalog.js'
import { gridOf } from '../../knf/patch/cycles.js'
import { clamp, lookup, write } from './patch.js'
import { strongestSpan } from './analysis.js'
import { media, monoSamples } from './material.js'
import { preview, previewAt } from './choices.js'
import { addPad, addPart, insert } from './compose.js'
import { build } from './create.js'
import { contact } from './contact.js'
import { recordedContacts } from './contact_capture.js'
import { extractTable } from './extract.js'
import { cycleBank, extractBank, resonatorBank } from './overtones.js'
import { extractBody } from './ringing.js'
import { extractField } from './texture.js'
import { sampleCut } from './wavetable.js'
import { recordedHits } from './captured_motion.js'
import { recordedTaps } from './tap_rhythm.js'
import { echoClock } from './timing.js'

const silence = 0.00003

// A file is already a deliberate cut. Keep its edges and register only
// the samples the player decides to use.
export function fileTake({ data, title }) {
  return cutTake({ samples: monoSamples(data), rate: data.sampleRate }, title, undefined, true)
}

// Leave the gaps between hits alone. Keep a millisecond either side
// of the audible region so a soft entrance doesn't turn into a click.
export function cutTake({ samples, rate }, title, key, keepEdges = false) {
  let first = samples.length,
    end = 0,
    peak = 0
  for (let i = 0; i < samples.length; i++) {
    const x = Math.abs(samples[i])
    if (x <= silence) continue
    if (!Number.isFinite(x)) throw Error('Invalid sample')
    first = Math.min(first, i)
    end = i + 1
    peak = Math.max(x, peak)
  }
  if (!end) throw Error('No sound captured')
  const margin = Math.ceil(rate / 1000)
  if (!keepEdges) samples = samples.slice(Math.max(0, first - margin), end + margin)
  if (peak > 1) {
    for (let i = 0; i < samples.length; i++) samples[i] /= peak
    peak = 1
  }
  const { initial, min, max } = defs.take.root
  return { samples, rate, title, peak, root: clamp(key ?? initial, min, max) }
}

// Trimming an already captured sound keeps the precise edges, including
// rests. Don't re-scan a long recording on every move of a handle.
export function takeRange(source) {
  let a = 0,
    b = 100,
    selected = source
  return {
    source,
    start: a,
    end: b,
    get take() {
      if (this.start === a && this.end === b) return selected
      a = this.start
      b = this.end
      const samples = sampleCut(source.samples, a, b)
      let peak = 0
      for (const x of samples) peak = Math.max(peak, Math.abs(x))
      selected = samples.length > 1 && peak > silence ? { ...source, samples, peak } : null
      return selected
    }
  }
}

// One temporary recording covers every selection, even while the player
// moves the cut. A saved sound will only carry the chosen samples.
export function hearTake(device, { source, start, end }, id) {
  const patch = build('Take', device)
  patch.main.level = 0
  const pad = device === 'Drum' ? addPad(patch, 'Take', 60) : null
  addPart(
    patch,
    'take',
    'Take',
    pad?.id,
    { asset: { id }, track: 0, start, end },
    { a: 0.1, s: 100, r: 12, level: 0, length: 0 }
  )
  const ms = (Math.abs(end - start) * 10 * source.samples.length) / source.rate
  return { patch, parts: patch.parts, pad, duration: ms + 55 }
}

// Aim the middle half of the grain at the strongest stretch in the take.
// The energy centroid also centres a short isolated hit in a long window.
export function takePosition(samples, rate) {
  const { centre } = strongestSpan(samples, Math.round((defs.take.size.initial * rate) / 2000))
  return 100 * clamp(centre / Math.max(1, samples.length - 1))
}

function recording({ samples, rate, title, store = media.fromSamples }, gain = 1) {
  if (gain > 1) samples = samples.map((x) => x * gain)
  return { id: store(samples, rate, title) }
}

// Hear a new layer alone at its own velocity. Replacements and effects
// need the existing signal to play through them.
export function previewCapture(s, create) {
  let added
  const candidate = preview(s, null, (p) => {
    added = create({ p, pad: s.pad, kit: s.kit })
    if (added.kind === 'part') s.localize(added, s.pad, p)
    return added
  })
  if (added.kind === 'part') {
    candidate.parts = [added]
    candidate.solo = added.id
  }
  return candidate
}

// A trial runs the same conversion on a copy. Only an accepted recording
// belongs in the sample list. Drawings need no recording at all.
export function takeTrials(s) {
  let frame
  function release() {
    frame?.release()
    frame = null
  }
  function withTake(take, prepare) {
    if (!take) throw Error('Choose a cut with sound')
    let next
    function store(samples, rate) {
      next = media.preview({ samples, rate })
      return next.id
    }
    try {
      const candidate = prepare({ ...take, store })
      release()
      frame = next
      return candidate
    } catch (error) {
      next?.release()
      throw error
    }
  }
  return {
    hear: (take, create) => withTake(take, (t) => previewCapture(s, (trial) => create(trial, t))),
    replace: (take, m) => withTake(take, (t) => previewAt(s, m, materialEdit(s, m, t))),
    release
  }
}

// Replacing material leaves the player's pitch, timing and connections intact.
// The geometry is part of the drawing because each tuning is relative to it.
const fromRecording = (take) => ({ asset: recording(take) })
const material = {
  take: fromRecording,
  convolve: fromRecording,
  echo: (take) => recordedTaps(recordedHits(take)),
  contact: (take) => ({ contacts: recordedContacts(take) }),
  bank: (take) => ({ partials: extractBank(take).partials }),
  table: (take) => ({ cycles: extractTable(take).cycles }),
  field: (take) => ({ points: extractField(take).points }),
  body: (take) => {
    const { mode, modes } = extractBody(take)
    return { mode, modes }
  }
}

const destinations = { echo: 'Taps', contour: 'Curve', imprint: 'Tone' }

export const takeTarget = (m) => destinations[m?.kind] ?? (material[m?.kind] && shapes[m.kind].name)

// Shared effects and gestures remain available on every pad. A local cut
// belongs to the selected stroke, even if another pad has the same names.
export function takeTargets(s, source) {
  return [...s.byId.values()].filter((m) => {
    if (m === source || !takeTarget(m)) return false
    const pad = s.owners.get(m.id)?.pad
    return !pad || pad === s.pad
  })
}

function materialEdit(s, m, take) {
  const scope = s.scopeFor(m)
  return (p) => {
    const node = lookup(p, m.id)
    const changes = material[node.kind](take)
    for (const [key, value] of Object.entries(changes)) write(p, node, key, value, scope)
    return node
  }
}

export function replaceMaterial(s, m, take) {
  return s.edit('Replace ' + takeTarget(m), materialEdit(s, m, take))
}

export function addTapDelay({ p }, take, bpm = p.seq.bpm) {
  const rhythm = recordedHits(take)
  return insert(p, null, 'echo', {
    ...echoClock(rhythm.time, bpm),
    ...recordedTaps(rhythm),
    spread: 0,
    feedback: 12,
    mix: 42,
    type: 1
  })
}

export function takePart(s, take, clock = 0) {
  const { samples, rate, root, peak = 1 } = take
  const scan = clock === grainRead || clock === orbitRead
  // Lift a quiet return to −6 dBFS, by at most 24 dB. Replacements
  // keep the recorded level, including differences between strokes.
  const asset = recording(take, clamp(0.5 / peak, 1, 16))
  const src = { asset, root, clock }
  if (scan) src.seek = takePosition(samples, rate)
  const amp = { a: scan ? 5 : 0.1, s: 100, r: scan ? 180 : 12 }
  if (s.kit) amp.length = Math.min(defs.amp.length.max, Math.ceil((1000 * samples.length) / rate))
  const name = scan ? defs.take.clock.options[clock] : 'Sample'
  return addPart(s.p, 'take', name, s.pad, src, amp)
}

// Start on the leading edge of a hit. The gap before it would be heard
// as a delay, or could fill the entire impulse on a long recording.
export function impulseStart({ samples, rate }, at = 0.5, radius = 0.5) {
  const last = samples.length - 1
  if (last < 1) return 0
  const offset = Math.round(clamp(at - radius) * last)
  const window = samples.subarray(offset, Math.round(clamp(at + radius) * last) + 1)
  const { start, end } = strongestSpan(window, Math.round(0.005 * rate))
  let peak = 0
  for (let i = start; i < end; ++i) peak = Math.max(peak, Math.abs(window[i]))
  if (peak <= silence) return at * 100
  let first = Math.max(0, start - Math.round(0.004 * rate))
  while (first < end && Math.abs(window[first]) < peak * 0.08) ++first
  return (100 * (offset + first)) / last
}

export function addConvolver(s, take) {
  const { min, max } = defs.convolve.time
  const duration = (1000 * take.samples.length) / take.rate
  const time = clamp(duration, min, max)
  const start = duration > max ? impulseStart(take) : 0
  return insert(s.p, null, 'convolve', { ...fromRecording(take), time, start })
}

export function convolveTake(s, take) {
  return s.edit('Add Convolver', () => addConvolver(s, take))
}

export function impulseRange({ samples, rate }, { start, time, reverse }) {
  const last = samples.length - 1
  const left = Math.round(last * start * 0.01)
  const right = Math.min(last, left + Math.max(1, Math.round(time * 0.001 * rate)) - 1)
  const a = (100 * left) / Math.max(1, last),
    b = (100 * right) / Math.max(1, last)
  return { a: reverse ? b : a, b: reverse ? a : b, ms: (1000 * (right - left + 1)) / rate }
}

// Leave space at both ends for the handles. Use whole frames for the
// window so the drawing, playhead and drag all have the same origin.
export function cutView({ samples, rate }, a, b, minimum = rate * 0.005) {
  const last = samples.length - 1
  const cut = Math.abs(b - a) * 0.01 * last
  const width = Math.min(last, Math.ceil(Math.max(minimum, 1.4 * cut)))
  const first = clamp(Math.round((a + b) * 0.005 * last - width / 2), 0, last - width)
  const left = last ? (first * 100) / last : 0
  const scale = last ? width / last : 1
  return { first, width, left, scale }
}

export function impulseView(frame, { a, b }) {
  const last = frame.samples.length - 1
  const reach = Math.round(defs.convolve.time.max * 0.001 * frame.rate) - 1
  const view = cutView(frame, a, b, last > 2 * reach ? reach / 8 : last)
  return { ...view, reach }
}

export function selectedCut(s, m) {
  const frame = media.frames.get(s.val(m, 'asset').id)
  const { samples, rate } = frame
  if (m.kind === 'convolve') {
    const { a, b } = impulseRange(frame, m)
    return { samples: sampleCut(samples, a, b), rate, title: m.name }
  }
  return {
    samples: sampleCut(samples, s.val(m, 'start'), s.val(m, 'end')),
    rate,
    root: s.val(m, 'root'),
    title: m.name
  }
}

export function tablePart(s, take) {
  const source = extractTable(take)
  return addPart(s.p, 'table', 'Wavetable', s.pad, { ...source, level: 42 })
}

// a new table follows the keyboard from the pitch of the captured note.
export function cyclePart(s, frame, kind = 'table') {
  if (kind === 'bank') return bankPart(s, cycleBank(frame), frame.name)
  const { samples, transpose, level, pan } = frame
  const whole = Math.round(transpose)
  const pitch = clamp(whole, defs.table.pitch.min, defs.table.pitch.max)
  const cents = 100 * (transpose - whole)
  const ratio = 2 ** ((whole - pitch) / 12)
  if (ratio < defs.table.ratio.min || ratio > defs.table.ratio.max)
    throw Error('Play a note closer to the sample root')
  const cycles = gridOf([{ at: 0, samples }])
  const tone = { cycles, pitch, cents, ratio, width: 0, level, pan }
  return addPart(s.p, 'table', frame.name ?? 'Wavetable', s.pad, tone)
}

export function bankPart(s, source, name = 'Partials', amp = {}) {
  return addPart(s.p, 'bank', name, s.pad, source, amp)
}

export function ringPart(s, body, key, partner = false) {
  // the resonator hears the old part's pitch. the new part starts
  // untransposed and may belong to a pad even for a shared resonator.
  const pad = s.p.pads.find((d) => d.id === s.pad)
  const root = (pad?.note ?? 60) + s.p.main.tune
  const source = resonatorBank(body, { key, root, partner })
  const amp = { a: 0.1, s: 100, r: 42 }
  if (pad) {
    const { rings, points } = source.partials
    const tail = Math.ceil(Math.max(...rings.filter((_, i) => points[0].levels[i])))
    amp.length = Math.min(defs.amp.length.max, tail)
    amp.r = clamp(tail - amp.length, amp.r, defs.amp.r.max)
  }
  return bankPart(s, source, 'Partials', amp)
}

export function partialPart(s, take) {
  const source = extractBank(take)
  const amp = { a: 1, s: 100, r: 42 }
  if (s.kit)
    amp.length = Math.min(defs.amp.length.max, Math.ceil((1000 * take.samples.length) / take.rate))
  return bankPart(s, source, take.title || 'Overtones', amp)
}

export function fieldPart(s, take) {
  const { points, time } = extractField(take)
  const amp = { a: 0.1, s: 100, r: 24 }
  if (s.kit) amp.length = Math.min(defs.amp.length.max, Math.ceil(time))
  return addPart(s.p, 'field', 'Noise field', s.pad, { points, time }, amp)
}

export function bodyPart(s, take, kind = 'contact') {
  const body = extractBody(take, s.kit ? 60 : take.root)
  if (s.kit) body.key = 0
  let source, amp
  if (kind === 'field') {
    const { points, time, noise } = extractField(take, 'Tap')
    source = { points, time, name: 'Brush', level: 88 }
    const d = Math.min(time, defs.amp.d.max)
    amp = { a: 0.1, d, curve: -12, s: 0, r: 18 }
    if (s.kit) amp.length = Math.min(Math.ceil(d), defs.amp.length.max)
    // More shell for a bell than a wash. Keep the attack audible in both.
    body.mix = Math.min(50, Math.round(14 - 12 * Math.log10(noise)))
  } else {
    const tap = { ...contact.make([], 0.2), rise: 0.06, decay: 0.12, level: 95 }
    source = { name: 'Tap', contacts: [tap], level: 80 }
  }
  const b = addPart(s.p, kind, 'Resonator', s.pad, source, { ...amp, level: 0 })
  insert(s.p, b, 'body', { ...body, name: 'Shell' })
  return b
}
