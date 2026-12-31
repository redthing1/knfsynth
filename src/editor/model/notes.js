import { math } from '../../host/wasm/module.js'
import { freq, midi } from '../fabric/parameter.js'

export const referenceKey = 60

// Keep the written pitch stable during a gesture. Meters can follow a
// particular playing voice, while edits use the key saved in the patch.
export function basePitch(s, part, scope) {
  if (!part) return referenceKey
  const root = part.pad ? s.byId.get(part.pad).note : referenceKey
  return root + s.p.main.tune + s.val(part.amp, 'pitch', scope)
}

const steps = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
const accidental = { '': 0, '#': 1, '♯': 1, b: -1, '♭': -1 }

function parseKey(text) {
  const match = /^([a-g])([#♯b♭]?)(-?\d{1,2})(?:\s*([+-])\s*(\d+(?:\.\d+)?)\s*(?:c|ct)?)?$/i.exec(
    text
  )
  if (!match) return NaN
  const [, name, sign, octave, direction, cents] = match
  const pitch =
    steps[name.toUpperCase()] + accidental[sign.toLowerCase()] + 12 * (Number(octave) + 1)
  const offset = direction ? Number(direction + cents) / 100 : 0
  return pitch + offset
}

function parse(text) {
  const pitch = parseKey(text)
  return Number.isFinite(pitch) ? math.hz(pitch) : NaN
}

// A named note is absolute even when the field normally edits an interval.
function entry(root = () => 0) {
  return (text) => {
    const raw = text.trim()
    if (/^[a-g]/i.test(raw)) return parseKey(raw) - root()
  }
}

function formatKey(pitch) {
  const key = Math.round(pitch)
  const cents = Math.round(100 * (pitch - key))
  return midi(key) + (cents ? ' ' + (cents > 0 ? '+' : '') + cents + ' ct' : '')
}

const pitch = (hz) => 69 + 12 * Math.log2(hz / math.hz(69))

// Keep the keys at the exact ends of an octave despite rounding in Hz.
const naturalKey = (hz, cents) => Number((pitch(hz) - cents / 100).toFixed(7))
const keyRange = (base, cents) => [Math.ceil(base - cents / 100), Math.floor(base + cents / 100)]

function format(hz) {
  return hz > 0 ? formatKey(pitch(hz)) : ''
}

// Store frequencies even when editing by note. Shift or a fine touch
// gesture can still put the sound anywhere between two semitones.
export function noteField(spec) {
  const first = Math.ceil(pitch(spec.min))
  const length = Math.floor(pitch(spec.max)) - first + 1
  return {
    ...spec,
    stops: Array.from({ length }, (_, i) => math.hz(first + i)),
    format,
    compact: (hz) => format(hz).replace(' ct', ''),
    notes: { parse, format: freq }
  }
}

// preserve the model's pitch when the adjustment returns to zero cents.
function detuning(hz, offset) {
  const centre = hz / 2 ** (offset / 1200)
  return {
    unit: 'Hz',
    from: (value) => (value > 0 ? 1200 * Math.log2(value / centre) : NaN),
    to: (value) => centre * 2 ** (value / 1200)
  }
}

export const notes = { parse, format, entry, formatKey, pitch, detuning, naturalKey, keyRange }
