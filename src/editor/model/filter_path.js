import { filterEngines } from '../../knf/patch/catalog.js'
import { chain } from './chain.js'
import { chainNodes } from './patch.js'

const isFilter = (m) => filterEngines.includes(m.kind)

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
  return { stages, filters, splits }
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

export function responseOf(stages, count, read, transfer) {
  function split(stage) {
    const mix = read(stage, 'mix') * 0.01
    const out = flat(1 - mix)
    for (const lane of stage.lanes) {
      if (!read(lane, 'on')) continue
      const gain = read(lane, 'level') * 0.01 * mix
      if (!gain) continue
      const branch = series(lane.fx)
      for (let i = 0; i < out.length; i++) out[i] += gain * branch[i]
    }
    return out
  }

  function flat(level) {
    const out = new Float64Array(count * 2)
    for (let i = 0; i < out.length; i += 2) out[i] = level
    return out
  }

  function series(fx) {
    let out
    for (const m of fx) {
      if (!read(m, 'on')) continue
      const next = m.kind === 'parallel' ? split(m) : transfer(m)
      if (!out) out = next
      else cascade(out, next)
    }
    return out ?? flat(1)
  }
  return series(stages)
}
