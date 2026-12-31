import { defs, fields, filterEngines, ratioStops } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'

// recover a small whole-number ratio when a saved value still matches it.
// arbitrary detuning stays a decimal, even when it is close to an interval.
export function fraction(value, limit = 16) {
  for (let bottom = 1; bottom <= limit; bottom++) {
    const top = Math.round(value * bottom)
    if (Math.abs(value - top / bottom) < 1e-10) return top + '/' + bottom
  }
}

export const ratioEntry = {
  format(value) {
    return fraction(value)?.replace('/', ':') ?? String(Number(value.toPrecision(5)))
  },
  parse(text) {
    if (!/[:/]/.test(text)) return
    const raw = text.trim()
    const pair = raw.match(/^(\d+)\s*[:/]\s*(\d+)$/)
    if (pair) return Number(pair[2]) ? Number(pair[1]) / Number(pair[2]) : NaN
    return NaN
  }
}

// A fraction of one trip. Bare numbers still mean percent.
export const fractionEntry = {
  format(value) {
    return fraction(value / 100) ?? Number(value.toFixed(2)) + ' %'
  },
  parse(text) {
    const ratio = ratioEntry.parse(text)
    if (ratio !== undefined) return ratio * 100
  }
}

// accept ratios alongside ordinary semitone and cent entries. a bare
// number is still an interval in semitones, even between two stops.
export const intervalEntry = {
  parse(text) {
    const ratio = ratioEntry.parse(text)
    if (ratio === undefined) return
    return ratio > 0 ? 12 * Math.log2(ratio) : NaN
  }
}

// the cutoff is a reference at middle C. a resonating return can
// sound below that frequency. ask the same model the plot uses.
function pitchAtKey(s, m, field) {
  const hz = math.hz(60)
  if (field === 'tune' && m.kind !== 'comb') return { hz, name: 'Pitch' }

  const settings = { kind: m.kind }
  for (const k of fields[m.kind]) settings[k] = s.val(m, k)
  const { cutoff, ring } = math.filterPitches(settings)
  if (!ring) return { hz, name: field === 'tune' ? 'Pitch' : 'Cutoff' }
  return { hz: hz * (cutoff / ring), name: 'Ring' }
}

export function keyIntervals(s, m, key) {
  if (!['key', 'cut', 'tune'].includes(key) || !s.owners.has(m.id)) return
  const field = filterEngines.includes(m.kind) ? 'cut' : 'tune'
  const spec = defs[m.kind]?.[field]
  if (!spec?.logPitch || (key !== field && key !== 'key')) return

  const { hz, name } = pitchAtKey(s, m, field)
  const ratios = ratioStops.filter((r) => hz * r >= spec.min && hz * r <= spec.max)
  const current = s.val(m, 'key') === 100 ? s.val(m, field) / hz : NaN
  const selected = ratios.findIndex((r) => Math.abs(r - current) < 1e-9)
  const pitch = s.param(m, field)
  const settings = (ratio) => ({ [field]: pitch.clamp(hz * ratio), key: 100 })
  return {
    name,
    ratios,
    selected,
    settings,
    set(ratio) {
      s.begin('Tune ' + m.name + ' to key')
      for (const [k, value] of Object.entries(settings(ratio))) s.update(m, k, value)
      s.finish()
    }
  }
}
