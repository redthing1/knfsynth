import { fields, filterEngines } from '../../knf/patch/catalog.js'
import { clamp } from './patch.js'

// a paint can miss an entire transient. keep the latest positions and
// controls, but the largest peaks since the previous paint.
export function meterFrame(earlier, next) {
  if (
    !earlier ||
    earlier.revision !== next.revision ||
    earlier.scope !== next.scope ||
    earlier.preview !== next.preview
  )
    return next
  const since = earlier.since ?? earlier.seconds
  if (next.seconds < earlier.seconds || next.seconds - since > 0.1) return next

  function peaks(field, join) {
    const result = { ...next[field] }
    for (const key in earlier[field]) {
      const last = earlier[field][key]
      result[key] = key in result ? join(last, result[key]) : last
    }
    return result
  }
  return {
    ...next,
    since,
    peak: Math.max(earlier.peak, next.peak),
    loss: peaks('loss', Math.max),
    cells: peaks('cells', Math.max),
    levels: peaks('levels', (a, b) => ({
      input: Math.max(a.input, b.input),
      output: Math.max(a.output, b.output)
    })),
    outlets: peaks('outlets', (a, b) => b.map((x, i) => Math.max(x, a[i] ?? 0)))
  }
}

export function meterScale(peak) {
  return peak > 0.001 ? clamp(1 + Math.log10(peak) / 3) : 0
}

// Fall through 60 dB in a third of a second, independent of frame rate.
export function outletMeter(m, count) {
  const levels = new Float32Array(count)
  let last = 0
  return (info) => {
    if (!info) return levels
    const dt = info.seconds - last
    last = info.seconds
    const peaks = info.outlets?.[m.id]
    for (let i = 0; i < count; i++) {
      const next = 100 * meterScale(peaks?.[i])
      levels[i] = Math.max(next, dt < 0 ? 0 : levels[i] - dt * 300)
    }
    return levels
  }
}

// Compare energies over the same passage. Hold the last useful reading
// through silence, so releasing a key leaves time to listen and choose.
export function levelWindow(seconds = 2) {
  const recent = []
  let trim

  function update(time, sample, depth = 1) {
    if (recent.at(-1)?.time === time) return false
    if (recent.at(-1)?.time > time) {
      recent.length = 0
      trim = undefined
    }
    while (recent.length && recent[0].time < time - seconds) recent.shift()
    if (sample) recent.push({ ...sample, time })

    if (!depth) trim = undefined
    else if (sample?.dryEnergy > 1e-7) {
      let dry = 0
      let wet = 0
      for (const p of recent) {
        dry += p.dryEnergy
        wet += p.wetEnergy
      }
      trim = wet > 1e-7 ? Math.round((100 * Math.log10(dry / wet)) / depth) / 10 : undefined
    }
    return true
  }
  return {
    update,
    seconds,
    recent,
    get trim() {
      return trim
    }
  }
}

// The circuit reports both arms before Trim and Mix. Editing either
// preserves the comparison. A different circuit or stroke starts afresh.
const circuits = new Map(
  ['drive', ...filterEngines].map((kind) => [
    kind,
    fields[kind].filter((k) => k !== 'trim' && k !== 'mix')
  ])
)

export function hasWetTrim(m) {
  return circuits.has(m.kind)
}

function agrees(s, m, held) {
  return (
    held?.scope === s.scopeFor(m) && circuits.get(m.kind).every((k) => s.val(m, k) === held.base[k])
  )
}

export class WetLevels {
  #readings = new WeakMap()
  #previewUntil

  hear(s, info) {
    if (info.preview) {
      this.#previewUntil = info.seconds
      return
    }
    // The preview key can still be releasing after the old graph returns.
    if (this.#previewUntil != null) {
      const newNote = info.age >= 0 && info.seconds - info.age * 0.001 > this.#previewUntil
      if (!newNote && !info.playing && (!info.count || info.gate != null)) return
      this.#previewUntil = undefined
    }
    for (const id in info.balance) {
      const m = s.byId.get(id)
      if (!m || !hasWetTrim(m) || (s.scopeFor(m) && s.local !== info.scope)) continue
      let held = this.#readings.get(m)
      if (!agrees(s, m, held)) {
        const base = {}
        for (const k of circuits.get(m.kind)) base[k] = s.val(m, k)
        held = { base, scope: s.scopeFor(m), level: levelWindow() }
        this.#readings.set(m, held)
      }
      held.level.update(info.seconds, info.balance[id])
    }
  }

  trim(s, m) {
    const held = this.#readings.get(m)
    return held && agrees(s, m, held) ? held.level.trim : undefined
  }
}
