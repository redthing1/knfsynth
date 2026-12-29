import { audioLinks, canDrive, oscillators } from '../../knf/patch/catalog.js'

import { scaledUnit } from '../fabric/parameter.js'

const inputsOf = (b, m) => b.sources.filter((src) => src.to === m.id)
const next = (b, m) => m.to && b.sources.find((o) => o.id === m.to)

// a pitch reference can go against the audio direction. each relation
// needs its own evaluation order, and only a loop in that relation is invalid.
function canConnect(part, source, target, key) {
  if (!canDrive(source) || !canDrive(target)) return false
  const seen = new Set([source.id])
  let node = target
  while (node) {
    if (seen.has(node.id)) return false
    seen.add(node.id)
    node = node[key] && part.sources.find((m) => m.id === node[key])
  }
  return true
}

const canFeed = (part, source, target) => canConnect(part, source, target, 'to')
export const canFollow = (part, source, target) => canConnect(part, source, target, 'follows')

export function pitchReferences(part, playing) {
  const needed = new Set(playing)
  for (const m of needed) {
    if (!m.follows) continue
    const parent = part.sources.find((other) => other.id === m.follows)
    if (parent) needed.add(parent)
  }
  return [...needed].slice(playing.length)
}

// each operator has one receiver. list the inputs beside their carrier in
// the browser, even if the player originally added them in another order.
export function sourceTree(part, root) {
  const rows = []
  function visit(source, target, depth) {
    const index = rows.length
    const row = { source, target, depth }
    rows.push(row)
    for (const input of inputsOf(part, source)) visit(input, source, depth + 1)
    row.size = rows.length - index
  }
  if (root) visit(root, null, 0)
  else for (const node of part.sources) if (!node.to) visit(node, null, 0)
  return rows
}

export function inputTree(part, root) {
  const keep = new Set(sourceTree(part, root).map((row) => row.source))
  return part.sources.filter((source) => keep.has(source))
}

// recover a small whole-number ratio when a saved value still matches it.
// arbitrary detuning stays a decimal, even when it is close to an interval.
export const ratioEntry = {
  format(value) {
    for (let bottom = 1; bottom <= 16; bottom++) {
      const top = Math.round(value * bottom)
      if (Math.abs(value - top / bottom) < 1e-10) return top + ':' + bottom
    }
    return String(Number(value.toPrecision(5)))
  },
  parse(text) {
    const raw = text.trim().replace(',', '.')
    const pair = raw.match(/^(\d+)\s*[:/]\s*(\d+)$/)
    if (pair) return Number(pair[2]) ? Number(pair[1]) / Number(pair[2]) : NaN
    return raw ? Number(raw) : NaN
  }
}

export function inputUnits(index) {
  const mode = audioLinks[index]
  return mode.range ? scaledUnit(mode.unit, mode.range / 100) : null
}

// new drivers follow the played key at a clean octave, without doubling.
// the sync master runs below the key to leave room between resets.
function inputSettings(kind, mode) {
  const role = audioLinks[mode]?.id
  if (!oscillators.includes(kind) || !role) throw Error('Choose an oscillator and input type')
  const sync = role === 'sync'
  const settings = { ratio: sync ? 0.5 : 2, link: mode, width: 0 }
  if (kind === 'osc') settings.shape = 0
  if (sync) settings.depth = 100
  return settings
}

// a source has one outgoing link, but may receive several inputs. trace
// the unambiguous stretch in both directions and keep junctions explicit.
function oscillatorPath(b, focus) {
  if (!canDrive(focus)) return []
  let head = focus
  for (;;) {
    const inputs = inputsOf(b, head)
    if (inputs.length !== 1) break
    head = inputs[0]
  }
  const steps = []
  for (let m = head; m; m = next(b, m)) {
    const inputs = inputsOf(b, m)
    steps.push({ node: m, inputs })
  }
  return steps
}

// show every unambiguous chain once, in signal order. at a junction the
// focused operator determines which of the inputs continues along the line.
export function oscillatorLines(b, focus) {
  const byOutput = new Map()
  const connected = new Set()
  const selected = oscillatorPath(b, focus)
  for (const m of b.sources) {
    if (m.to || !inputsOf(b, m).length) continue
    const steps = selected.at(-1)?.node === m ? selected : oscillatorPath(b, m)
    byOutput.set(m, steps)
    for (const { node } of steps) {
      if (node.to) connected.add(node)
    }
  }
  const branches = b.sources.filter((m) => m.to && !connected.has(m))
  return { byOutput, branches }
}

export { canFeed, inputsOf, oscillatorPath, inputSettings }
