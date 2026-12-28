import { canDrive } from '../../knf/patch/catalog.js'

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

export { canFeed, inputsOf, oscillatorPath }
