import { gridOf } from '../../knf/patch/cycles.js'
import { documents } from '../../host/wasm/module.js'
import {
  limits,
  optionalPorts,
  defs,
  shapes,
  feedbackPaths,
  memberFields,
  tapFields,
  isOscillator
} from '../../knf/patch/catalog.js'
import { modeShape } from './resonator.js'
import { publishMacro } from './automation.js'
import { clamp, unique, copy, all, modules } from './patch.js'

// Undo, comparisons and the DSP exchange small stable sample IDs. A saved
// patch carries its own recordings, including sounds parked in other engines.
const rows = new Map(),
  frames = new Map()
const maxSeconds = limits.recordingSeconds
let count = 0

function register(list) {
  const decoded = documents.collect(list)
  if (list.some((row) => frames.has(row.id))) throw Error('Duplicate recording')
  for (const row of list) {
    rows.set(row.id, Object.freeze({ ...row }))
    frames.set(row.id, decoded.get(row.id))
  }
}

function selectDefault(id) {
  if (!rows.has(id)) throw Error('Missing default sample')
  media.defaultRecording = id
}

function free(ids) {
  let id
  do id = 'user' + ++count
  while (frames.has(id) || ids?.has(id))
  return id
}

// positions run from the first sample to the last, including both endpoints.
export const sampleExtent = ({ samples, rate }) => (1000 * (samples.length - 1)) / rate

export function monoSamples(buffer) {
  if (buffer.duration > maxSeconds) throw Error('Choose audio up to ' + maxSeconds + ' seconds')
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
    buffer.getChannelData(i)
  )
  if (channels.length === 1) return channels[0]
  const result = new Float32Array(buffer.length)
  for (let i = 0; i < buffer.length; i++) {
    let x = 0
    for (const channel of channels) x += channel[i]
    result[i] = x / channels.length
  }
  return result
}

function fromBuffer(buffer, title) {
  return fromSamples(monoSamples(buffer), buffer.sampleRate, title)
}

function encode(mono) {
  const bytes = new Uint8Array(mono.length * 3)
  for (let i = 0; i < mono.length; i++) {
    const f = Math.round(clamp(mono[i] * 8388608, -8388608, 8388607))
    bytes[i * 3] = f
    bytes[i * 3 + 1] = f >> 8
    bytes[i * 3 + 2] = f >> 16
  }
  let raw = ''
  for (let i = 0; i < bytes.length; i += 16384)
    raw += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return btoa(raw)
}

function preview({ samples, rate }) {
  const id = free()
  // The web player can read the original floats. Keep temporary material
  // out of the sample list and off the permanent deduplication path.
  frames.set(id, { samples, rate })
  return { id, release: () => frames.delete(id) }
}

function fromSamples(mono, rate, title) {
  const pcm = encode(mono)
  for (const r of rows.values()) if (r.rate === rate && r.pcm === pcm) return r.id
  const id = free(),
    name = unique([...rows.values()], title.slice(0, 60) || 'Take')
  register([{ id, name, rate, pcm }])
  return id
}

function sampleReferences(nodes, local, includeParked = true) {
  const result = []
  function add(strokes) {
    for (const map of Object.values(strokes))
      for (const [k, asset] of Object.entries(map)) if (k.endsWith('.asset')) result.push(asset)
  }
  for (const m of nodes) {
    if (m.asset) result.push(m.asset)
    if (includeParked && m.variants) {
      for (const variant of Object.values(m.variants)) {
        if (!variant.asset) continue
        result.push(variant.asset)
        if (variant.locals) add(variant.locals)
      }
    }
  }
  add(local)
  return result
}

const references = (p, parked) => sampleReferences(modules(p), p.local, parked)

function recordingNames(nodes, local) {
  const ids = new Set(sampleReferences(nodes, local).map((x) => x.id))
  return Array.from(ids, (id) => rows.get(id)?.name ?? 'Take')
}

function active(p, already) {
  const items = []
  const ids = new Set(references(p, false).map((x) => x.id))
  for (const id of ids)
    if (!already?.has(id)) {
      const frame = frames.get(id)
      if (!frame) throw Error('Missing recording')
      items.push([id, frame])
    }
  return items
}

function recordings(data) {
  const patches = data.sides || [data]
  const ids = new Set(patches.flatMap((p) => references(p)).map((x) => x.id))
  return Array.from(ids, (id) => {
    const row = rows.get(id)
    if (row) return row
    const frame = frames.get(id)
    if (!frame) throw Error('Missing recording')
    // A native preview needs the same portable PCM as a saved instrument.
    return (frame.row ??= { id, name: 'Take', rate: frame.rate, pcm: encode(frame.samples) })
  })
}

function attach(data) {
  const files = recordings(data)
  return files.length ? { ...data, recordings: files.map((row) => ({ ...row })) } : data
}

function checked(file) {
  return documents.check(file)
}

function sides(data) {
  if (!data.sides) {
    if (!Object.hasOwn(data, 'view')) return { patch: data }
    const { view, ...patch } = data
    return { patch, view }
  }
  const [patch, other] = data.sides
  return { patch, other, second: !!data.active, view: data.view }
}

// indexing validates both sides without adding their takes to the editor.
const inspect = (file) => sides(checked(file))

// Omit unused intervals and delay taps. Stroke overrides are separate,
// including an explicit zero.
function portable(data) {
  const file = copy(data)
  for (const patch of file.sides || [file]) {
    for (const m of models(patch)) {
      if (m.kind === 'event') {
        if (m.pitch === defs.event.pitch.initial) delete m.pitch
        if (!m.tie) delete m.tie
      }
      const keys = m.kind === 'echo' ? tapFields : isOscillator(m) ? memberFields[m.kind] : []
      for (const key of keys) if (m[key] === defs[m.kind][key].initial) delete m[key]
    }
  }
  return file
}

const pack = (data) => checked(attach(portable(data)))

function pair(a, b, active = 0, view) {
  return { format: 'KNF A/B', version: 1, sides: [a, b], active, view }
}

function snapshot(s, view) {
  return attach(pair(s.bank[0].p, s.bank[1].p, s.active, view))
}

const comparison = (s, view) => pack(pair(s.bank[0].p, s.bank[1].p, s.active, view))

function restore(patches, recordings, decoded) {
  // validate the complete document first. a bad second side cannot change
  // the session's sample pool, even if the first side uses a new recording.
  const needed = new Set(decoded.keys())
  const mapped = new Map(),
    pending = []

  for (const original of recordings) {
    const { id, name, rate, pcm } = original
    const old = rows.get(id)
    const matches = (r) => r.name === name && r.rate === rate && r.pcm === pcm
    if (old) {
      // a recording id belongs to its file. preserve the label and deduplicate
      // later opens even if we had to allocate a different id here.
      const existing = matches(old) ? old : Array.from(rows.values()).find(matches)
      if (existing) {
        mapped.set(id, existing.id)
        continue
      }
    }
    const row = Object.freeze({ ...original, id: frames.has(id) ? free(needed) : id })
    mapped.set(id, row.id)
    pending.push({ row, frame: decoded.get(id) })
  }

  for (const patch of patches) {
    for (const ref of references(patch)) ref.id = mapped.get(ref.id)
  }
  for (const { row, frame } of pending) {
    rows.set(row.id, row)
    frames.set(row.id, frame)
  }
}

function* models(p) {
  for (const m of all(p)) {
    const variants = Object.values(m.variants || {})
    const parked = variants.flatMap((v) => v.parked || [])
    yield m
    yield* variants
    yield* parked
  }
}

function fillDefaults(p) {
  // Saved slots take precedence, including holes reserved by the host.
  const first = p.automation?.length ?? 0
  for (const m of p.mods) if (m.host !== false) publishMacro(p, m, first)
  for (const model of models(p)) {
    if (feedbackPaths[model.kind]) model.fx ??= []
    const normalize = model.kind === 'body' ? modeShape : model.kind === 'table' ? gridOf : null
    if (normalize) {
      const key = shapes[model.kind].key
      if (Array.isArray(model[key])) model[key] = normalize(model[key])
      const id = model.id + '.' + key
      for (const stroke of Object.values(model.locals || p.local)) {
        if (Array.isArray(stroke[id])) stroke[id] = normalize(stroke[id])
      }
    }
    if ((model.kind === 'amp' || model.kind === 'env') && !Object.hasOwn(model, 'releaseBend')) {
      model.releaseBend = documents.inheritedRelease(model.curve)
      const key = model.id + '.curve'
      const target = model.id + '.releaseBend'
      for (const stroke of Object.values(model.locals || p.local)) {
        if (Object.hasOwn(stroke, key) && !Object.hasOwn(stroke, target))
          stroke[target] = documents.inheritedRelease(stroke[key])
      }
    }
    for (const key of optionalPorts[model.kind] || []) {
      if (!Object.hasOwn(model, key)) model[key] = defs[model.kind][key].initial
    }
  }
}

function open(input) {
  const { file, frames: decoded } = documents.open(input)
  const { recordings = [], ...body } = file
  const data = copy(body)
  const patches = data.sides || [data]
  for (const p of patches) fillDefaults(p)
  restore(patches, recordings, decoded)
  return sides(data)
}

export function validate(p, other) {
  // the two sides share one file and pay for each unique recording once.
  const data = other ? pair(p, other) : p
  documents.checkEdit(data, recordings(data), portable)
  return p
}

export const media = {
  rows,
  frames,
  register,
  selectDefault,
  fromBuffer,
  fromSamples,
  preview,
  active,
  recordingNames,
  recordings,
  inspect,
  sides,
  pack,
  snapshot,
  comparison,
  open,
  maxSeconds
}
