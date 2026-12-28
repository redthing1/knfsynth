import { limits } from '../../knf/patch/catalog.js'
import { clamp } from './patch.js'

const length = limits.cycleSamples

const shapes = {
  Sine: (t) => Math.sin(2 * Math.PI * t),
  Triangle: (t) => 1 - 4 * Math.abs(((t + 0.25) % 1) - 0.5),
  Saw: (t) => (t ? 1 - 2 * t : 0),
  Square: (t) => (t === 0 || t === 0.5 ? 0 : t < 0.5 ? 1 : -1)
}

const level = (value) => +clamp(value, -1, 1).toFixed(6)
const cycle = (name) => Array.from({ length }, (_, i) => level(shapes[name](i / length)))
const initialCycles = () => ['Sine', 'Triangle', 'Saw', 'Square'].map(cycle)

export { shapes, cycle, initialCycles }
