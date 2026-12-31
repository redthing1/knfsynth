import { limits } from '../../knf/patch/catalog.js'

// An editor can reshape a bank in place. Take the values once, in native
// precision, so a later drag cannot change a queued preview or its identity.
// Small drawings and extended records stay on the ordinary document path.
function bankSource(bank) {
  const { offsets, group, rings, points } = bank
  const width = offsets?.length
  const count = points?.length
  if (
    !Array.isArray(offsets) ||
    !Array.isArray(points) ||
    width > limits.partials ||
    count > limits.frames ||
    width * count < 512 ||
    Object.keys(bank).length !== (rings === undefined ? 3 : 4)
  )
    return

  const data = new Float64Array(3 + (rings === undefined ? 2 : 3) * width + count * (1 + 2 * width))
  data[0] = width
  data[1] = count
  data[2] = Number(rings !== undefined)
  let at = 3
  function put(row) {
    if (!Array.isArray(row) || row.length !== width) return false
    for (let i = 0; i < width; i++) {
      if (typeof row[i] !== 'number') return false
      data[at++] = row[i]
    }
    return true
  }
  if (!put(offsets) || !put(group) || (rings !== undefined && !put(rings))) return
  for (const point of points) {
    if (typeof point?.at !== 'number' || Object.keys(point).length !== 3) return
    data[at++] = point.at
    if (!put(point.levels) || !put(point.phases)) return
  }
  return data
}

function sameBank(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

export { bankSource, sameBank }
