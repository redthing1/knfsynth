import { filterEngines } from '../../knf/patch/catalog.js'
import { chain } from './chain.js'
import { chainNodes } from './patch.js'

const isFilter = (m) => filterEngines.includes(m.kind) || m.kind === 'eq'

function hasResponse(stage) {
  if (isFilter(stage)) return true
  return stage.kind === 'parallel' && stage.lanes.every((lane) => lane.fx.every(hasResponse))
}

// a split has a single input. independent sends, different sources and
// processors without a transfer function end a comparable run of filters.
export function filterPath(patch, anchor) {
  if (!anchor || !hasResponse(anchor)) return
  const place = chain.locate(patch, anchor)
  if (!place) return
  let { order, index } = place
  for (const step of place.through.slice().reverse()) {
    if (!hasResponse(step.stage)) break
    order = step.order
    index = step.index
  }
  let start = index,
    end = index + 1
  while (start > 0 && hasResponse(order[start - 1])) start--
  while (end < order.length && hasResponse(order[end])) end++

  const stages = order.slice(start, end)
  const nodes = chainNodes(stages)
  const filters = nodes.filter(isFilter)
  const splits = nodes.filter((m) => m.kind === 'parallel')
  if (!filters.length || (filters.length === 1 && !splits.length)) return
  const fields = filters.map((m) => m.id + (m.kind === 'eq' ? '.depth' : '.cut'))
  return { stages, filters, splits, fields }
}

// keep phase until the last join. two paths of equal magnitude can cancel.
function cascade(left, right) {
  for (let i = 0; i < left.length; i += 2) {
    const x = left[i],
      y = left[i + 1]
    left[i] = x * right[i] - y * right[i + 1]
    left[i + 1] = x * right[i + 1] + y * right[i]
  }
}

export function responseOf(stages, count, read, transfer, reference) {
  let clock
  function align({ curve, depth }, target) {
    if (depth === target) return
    clock ??= reference()
    for (let i = depth; i < target; i++) cascade(curve, clock)
  }

  function split(stage) {
    const mix = read(stage, 'mix') * 0.01
    const dry = { curve: flat(1 - mix), depth: 0 }
    if (!mix) return dry

    const branches = []
    let depth = 0
    for (const lane of stage.lanes) {
      if (!read(lane, 'on')) continue
      const gain = read(lane, 'level') * 0.01 * mix
      if (!gain) continue
      const path = series(lane.fx)
      branches.push({ path, gain })
      depth = Math.max(depth, path.depth)
    }

    // apply the same converter response to every shorter branch at the join.
    if (mix < 1) align(dry, depth)
    const curve = dry.curve
    for (const { path, gain } of branches) {
      align(path, depth)
      for (let i = 0; i < curve.length; i++) curve[i] += gain * path.curve[i]
    }
    return { curve, depth }
  }

  function flat(level) {
    const out = new Float64Array(count * 2)
    for (let i = 0; i < out.length; i += 2) out[i] = level
    return out
  }

  function series(fx) {
    let curve,
      depth = 0
    for (const m of fx) {
      if (!read(m, 'on')) continue
      const next = m.kind === 'parallel' ? split(m) : transfer(m)
      depth += next.depth
      if (!curve) curve = next.curve
      else cascade(curve, next.curve)
    }
    return { curve: curve ?? flat(1), depth }
  }
  return series(stages).curve
}
