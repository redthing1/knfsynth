import { imprintBands } from '../../knf/patch/catalog.js'

// Store the colour before pitch and detail. A stroke can start by
// catching the shape on screen and continue straight into editing it.
export function freezeImprint(s, m, source) {
  const drawing = s.pending
  if (!drawing) s.begin('Freeze ' + m.name)
  if (source) {
    const follow = s.val(m, 'motion') * 0.01
    for (const [i, { key }] of imprintBands.entries()) {
      const old = s.val(m, key)
      s.update(m, key, old + follow * (source[i] - old))
    }
  }
  s.update(m, 'motion', 0)
  if (!drawing) s.finish()
}

export function drawImprint(s, m, source) {
  if (s.val(m, 'motion') === 100) freezeImprint(s, m, source)
  let previous, last
  return (index, value) => {
    const count = previous == null ? 0 : Math.abs(index - previous)
    for (let j = 1; j < count; ++j) {
      const i = previous + Math.sign(index - previous) * j
      s.update(m, imprintBands[i].key, last + ((value - last) * j) / count)
    }
    s.update(m, imprintBands[index].key, value)
    previous = index
    last = value
  }
}
