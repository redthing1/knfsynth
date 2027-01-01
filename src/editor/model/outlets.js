import { labels, sourceBands } from '../../knf/patch/catalog.js'

export const sourceMixerName = 'Sources'
export const sourceLaneName = (index) => labels.lane + ' ' + index

export const restName = (m) => sourceBands[m.kind]?.[0]
export const bandName = (m) => sourceBands[m.kind]?.[1]
export function outletName(m, outlet, { band, brief } = {}) {
  if (!outlet) return m.name
  const range = outlet === 'band' ? band || bandName(m) : restName(m)
  const name = range || 'No band'
  return brief ? name : m.name + ' · ' + name
}

// a missing band output follows the source, including future reroutes.
// an empty id explicitly sends just this band straight to the amp.
export const separated = (m) => m.bandOutput != null

export function outlets(nodes) {
  return nodes.flatMap((node) => {
    const main = { node, output: node.output }
    if (!separated(node)) return [main]
    return [main, { node, band: true, output: node.bandOutput }]
  })
}

// a saved engine owns its second outlet until that engine is restored.
export function savedBands(owner, lane) {
  const outputs = []
  for (const node of owner.sources || [])
    for (const saved of Object.values(node.variants || {}))
      if (saved.bandOutput === lane.id) outputs.push({ node, saved })
  return outputs
}

export function reunite(m) {
  if (m.bandOutput === (m.output || '')) delete m.bandOutput
}

export function connectBand(m, lane) {
  if (!bandName(m)) throw Error('This source has one output')
  m.bandOutput = lane?.id || ''
  reunite(m)
}

// keep independent sources on the two existing paths after separating the
// actual oscillators. no band send should survive on an empty half.
export function divideOutputs(m, upper) {
  const to = m.bandOutput ?? m.output
  if (to) upper.output = to
  else delete upper.output
  delete upper.bandOutput
  delete m.bandOutput
}

export function mapOutputs(m, ids) {
  for (const key of ['output', 'bandOutput']) {
    const target = m[key]
    if (!target) continue
    if (ids.has(target)) m[key] = ids.get(target)
    else delete m[key]
  }
}
