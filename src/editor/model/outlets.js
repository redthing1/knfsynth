// a missing band output follows the source, including future reroutes.
// an empty id explicitly sends just this band straight to the amp.
const bands = {
  wave: ['Low', 'High'],
  bank: ['Rest', 'Group'],
  table: ['Rest', 'Group']
}

export const restName = (m) => bands[m.kind]?.[0]
export const bandName = (m) => bands[m.kind]?.[1]
export function outletName(m, outlet, { band, brief } = {}) {
  if (!outlet) return m.name
  const range = outlet === 'band' ? band || bandName(m) : restName(m)
  const name = range || 'No band'
  return brief ? name : m.name + ' · ' + name
}

export const separated = (m) => m.bandOutput != null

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
