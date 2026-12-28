import { defs, labels, synths, mixers, limits, bandEdges } from '../../knf/patch/catalog.js'
import { contact } from './contact.js'
import { media } from './material.js'
import { modeShape } from './resonator.js'
import { repeat } from './repeat.js'
import { initialCycles } from './wavetable.js'

export function partials(n = 24) {
  const levels = Array.from({ length: n }, (_, i) => 0.5 / (1 + i))
  return {
    offsets: Array(n).fill(0),
    group: levels.map((_, i) => +(i >= 4)),
    points: [{ at: 0, levels, phases: Array(n).fill(-0.25) }]
  }
}

const defaults = (kind) =>
  Object.fromEntries(Object.entries(defs[kind] || {}).map(([k, d]) => [k, d.initial]))
function create(kind, id, name, values = {}) {
  let extra = {}
  if (kind === 'wave')
    extra = {
      frames: [0, 1].map((j) =>
        Array.from(
          { length: limits.harmonics },
          (_, i) => +((j ? (i % 2 === 0 ? 1 : 0) : 1) / (i + 1)).toFixed(4)
        )
      )
    }
  if (kind === 'table') extra = { cycles: initialCycles() }
  if (kind === 'bank') extra = { partials: partials() }
  if (kind === 'take') extra = { asset: { id: media.defaultRecording } }
  if (kind === 'contact') extra = { contacts: [contact.make()] }
  if (kind === 'field')
    extra = {
      points: [0, 0.27, 1].map((at, j) => ({
        at,
        bands: Array.from(
          { length: bandEdges.length - 1 },
          (_, i) => 0.08 + 0.7 * Math.exp(-((i - [4, 13, 7][j]) ** 2) / 12)
        )
      }))
    }
  if (kind === 'contour')
    extra = {
      line: {
        held: [
          { at: 0, level: 0 },
          { at: 0.16, level: 1, bend: 24 },
          { at: 0.46, level: 0.35, bend: 18 },
          { at: 1, level: 0.77, bend: -16 }
        ],
        loop: 2,
        release: [{ at: 1, level: 0, bend: 24 }]
      }
    }
  if (kind === 'repeat')
    extra = {
      grid: Array.from({ length: limits.repeatSteps }, repeat.initial)
    }
  if (kind === 'body') extra = { modes: modeShape() }
  if (kind === 'part') extra = { sources: [], fx: [], pad: '' }
  if (mixers.includes(kind)) extra = { lanes: [] }
  if (kind === 'lane') extra = { fx: [] }
  if (synths.includes(kind)) extra.to = ''
  return { id, kind, name: name || labels[kind], ...defaults(kind), ...extra, ...values }
}

function build(name, device = 'Voice') {
  return {
    version: 1,
    name,
    device,
    serial: 0,
    parts: [],
    pads: [],
    mods: [],
    links: [],
    local: {},
    echo: create('echo', 'echo', 'Echo'),
    main: create('main', 'main', 'Output'),
    bus: [],
    seq: create('transport', 'loop', 'Loop', { events: [], steps: 16 })
  }
}

export { build, create, defaults }
