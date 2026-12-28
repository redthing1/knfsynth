import { math } from '../../host/wasm/module.js'
import { midi } from '../fabric/parameter.js'

const steps = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
const accidental = { '': 0, '#': 1, '♯': 1, b: -1, '♭': -1 }

function parse(text) {
  const match = /^([a-g])([#♯b♭]?)(-?\d{1,2})(?:\s*([+-])\s*(\d+(?:\.\d+)?)\s*(?:c|ct)?)?$/i.exec(
    text
  )
  if (!match) return NaN
  const [, name, sign, octave, direction, cents] = match
  const key = steps[name.toUpperCase()] + accidental[sign.toLowerCase()] + 12 * (Number(octave) + 1)
  const offset = direction ? Number(direction + cents) / 100 : 0
  return math.hz(key + offset)
}

function format(hz) {
  if (!(hz > 0)) return ''
  const pitch = 69 + 12 * Math.log2(hz / math.hz(69))
  const key = Math.round(pitch)
  const cents = Math.round(100 * (pitch - key))
  return midi(key) + (cents ? ' ' + (cents > 0 ? '+' : '') + cents + ' ct' : '')
}

export const notes = { parse, format }
