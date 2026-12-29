// fill the control columns skipped by a fast drag, in either direction.
export function stroke(s, m, keys) {
  let previous, last
  return (index, value) => {
    const count = previous == null ? 0 : Math.abs(index - previous)
    for (let j = 1; j < count; ++j) {
      const i = previous + Math.sign(index - previous) * j
      s.update(m, keys[i], last + ((value - last) * j) / count)
    }
    s.update(m, keys[index], value)
    previous = index
    last = value
  }
}
