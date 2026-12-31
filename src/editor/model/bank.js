import { notes } from './notes.js'
import { fitRing } from './ring.js'
import { divideOutputs } from './outlets.js'
import { math } from '../../host/wasm/module.js'
import { limits } from '../../knf/patch/catalog.js'
import { framesAt } from '../../knf/patch/frames.js'
import { clean } from './compose.js'
import { copy, unique, address } from './patch.js'
import { paste, localParts } from './transfer.js'

// a new view starts at the largest drawn peak across the whole gesture.
// equal peaks keep the lower partial and an empty drawing opens at one.
function strongest({ points }) {
  let selected = 0,
    peak = 0
  for (const { levels } of points) {
    for (let i = 0; i < levels.length; i++) {
      const level = levels[i]
      if (level > peak || (level === peak && i < selected)) {
        peak = level
        selected = i
      }
    }
  }
  return selected
}

// a fixed group transposes a whole tone. a band can split that tone
// between two pitches, so keep its input as a stable tuning reference.
const fixedGroup = (region, i) => !region.radius && region.weights[i]

function frequency(region, i) {
  return region.fundamental * region.ratios[i] * (fixedGroup(region, i) ? region.transpose : 1)
}

function tuning(x, i, region) {
  return notes.detuning(frequency(region, i), x.offsets[i])
}

function setRing(x, i, value) {
  if (!x.rings && !value) return
  x.rings ??= repeat(x.group.length)
  x.rings[i] = value
  if (!value && !x.rings.some(Boolean)) delete x.rings
}

const life = (region, i) => (fixedGroup(region, i) ? region.life : 1)

function copyRing(x, frame, region, i) {
  const level = x.points[frame].levels[i]
  if (!level || !x.rings?.[i]) return
  return { frequency: frequency(region, i), duration: x.rings[i] * life(region, i), level }
}

function pasteRing(x, frame, region, selected, ring) {
  const fit = fitRing(x.offsets, selected, 1, limits.partialRing, (i) => ({
    cents: tuning(x, i, region).from(ring.frequency),
    length: ring.duration / life(region, i)
  }))
  if (!fit) return
  const { i, cents, length } = fit
  const partials = copy(x)
  partials.offsets[i] = cents
  partials.points[frame].levels[i] = ring.level
  setRing(partials, i, length)
  return { i, partials }
}

function fieldBands(points, t) {
  const [a, b, u] = framesAt(points, t)
  return a.bands.map((level, i) => level + u * (b.bands[i] - level))
}

const repeat = (n, x = 0) => Array(n).fill(x)

function resize(x, n) {
  const { offsets, group } = x
  if (!Number.isInteger(n) || n < 1 || n > limits.partials) throw Error('Choose 1–128 partials')
  function size(a, add = 0) {
    if (a.length > n) a.length = n
    if (a.length < n) a.push(...repeat(n - a.length, add))
  }
  size(offsets)
  size(group)
  if (x.rings) size(x.rings)
  for (const f of x.points) {
    size(f.levels)
    size(f.phases, -0.25)
  }
}
// Between two frames, interpolate real and imaginary oscillator
// coefficients. Crossing ±180 degrees must follow the short way around.
function insert(points, i, position) {
  if (points.length === 1) {
    const f = copy(points[0])
    points[0].at = 0
    f.at = 1
    points.push(f)
    return
  }
  const at = position ?? (points[i].at + points[i + 1].at) * 0.5
  const size = points[0].levels.length
  const values = math.spectrum(points, at, new Float64Array(size * 2))
  const f = { at, levels: [], phases: [] }
  for (let k = 0; k < size; k++) {
    const real = values[2 * k],
      imag = values[2 * k + 1]
    f.levels.push(Math.min(1, Math.hypot(real, imag)))
    f.phases.push(Math.atan2(imag, real) / (2 * Math.PI))
  }
  points.splice(i + 1, 0, f)
}

const odd = (i) => 1 - (i % 2)
const even = (i) => i % 2
const multiple = (i, divisor) => +((i + 1) % divisor === 0)

function groupName({ group }) {
  const count = group.reduce((n, on) => n + on, 0)
  if (!count) return 'None'
  if (count === group.length) return 'All'

  const first = group.indexOf(1) + 1
  const last = group.lastIndexOf(1) + 1
  if (count === 1) return 'Only ' + first
  if (last - first + 1 === count) return first + '–' + last
  if (group.every((on, i) => on === even(i))) return 'Even'
  if (group.every((on, i) => on === odd(i))) return 'Odd'
  if (group.every((on, i) => on === multiple(i, first))) return '×' + first
  return count + ' of ' + group.length
}

function mask(x, mode, index, end = index) {
  const selected = {
    All: () => 1,
    None: () => 0,
    Invert: (i) => 1 - x.group[i],
    Odd: odd,
    Even: even,
    Above: (i) => +(i >= index),
    Below: (i) => +(i <= index),
    One: (i) => +(i === index),
    Range: (i) => +(i >= Math.min(index, end) && i <= Math.max(index, end)),
    Multiples: (i) => multiple(i, index + 1)
  }[mode]
  x.group = x.group.map((_, i) => selected(i))
}

const canSplit = (x) => x.group.includes(0) && x.group.includes(1)
function extract(p, b, m, phases = {}) {
  if (!canSplit(m.partials) || b.sources.length >= limits.chain)
    throw Error('Select some of the partials in Shared')
  const q = paste(p, localParts(p, [{ ...b, sources: [m], fx: [] }]), b.pad, true)
  p.parts.pop()
  const n = q.sources[0]
  phases[n.id] = m.id
  // a soft edge leaves part of each member on the dry path.
  const band = m.window || Object.values(p.local).some((map) => map[address(m, 'window')])
  if (band) {
    if (m.output) n.output = m.output
    if (m.bandOutput != null) n.bandOutput = m.bandOutput
    delete m.bandOutput
  } else divideOutputs(m, n)
  n.name = unique(b.sources, 'Group')
  b.sources.splice(b.sources.indexOf(m) + 1, 0, n)
  function silence(data, included) {
    for (const f of data.points)
      for (let i = 0; i < f.levels.length; i++) if (!!data.group[i] === included) f.levels[i] = 0
  }
  silence(m.partials, true)
  silence(n.partials, false)
  for (const map of Object.values(p.local)) {
    const old = map[address(m, 'partials')],
      next = map[address(n, 'partials')]
    if (old) silence(old, true)
    if (next) silence(next, false)
  }
  clean(p)
  if (p.links.length > limits.routes) throw Error('Too many assignments to duplicate this source')
  return n
}

const modes = ['Level', 'Phase', 'Tune', 'Ring', 'Group', 'Curves']
export const bank = {
  modes,
  strongest,
  frequency,
  tuning,
  setRing,
  copyRing,
  pasteRing,
  resize,
  insert,
  mask,
  groupName,
  canSplit,
  extract
}

export { fieldBands }
