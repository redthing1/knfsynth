import { audioLinks, canDrive, defs, oscillators } from '../../knf/patch/catalog.js'

import { scaledUnit } from '../fabric/parameter.js'

const inputsOf = (b, m) => b.sources.filter((src) => src.to === m.id)
const next = (b, m) => m.to && b.sources.find((o) => o.id === m.to)

function canFeed(b, src, target) {
  if (!canDrive(target) || !canDrive(src)) return false
  const seen = new Set([src.id])
  for (let m = target; m; m = next(b, m)) {
    if (seen.has(m.id)) return false
    seen.add(m.id)
  }
  return true
}

export function inputTree(b, m) {
  // each operator has one audio destination, so an entire input path
  // can move with its carrier. keep the original display order.
  const keep = new Set([m])
  for (const node of keep) for (const source of inputsOf(b, node)) keep.add(source)
  return b.sources.filter((source) => keep.has(source))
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
  const tuning = defs[kind].ratio ? { ratio: sync ? 0.5 : 2 } : { pitch: sync ? -12 : 12 }
  const settings = { ...tuning, link: mode, width: 0 }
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

export { canFeed, inputsOf, oscillatorPath, inputSettings }
