export const columnAt = (x, count) => Math.max(0, Math.min(count - 1, Math.floor(x * count)))

// Follow the tip in the active column. Leave the height at each centre
// behind, so the result doesn't depend on how many pointer moves arrived.
export function columnStroke(count, start) {
  let last = start && { x: start.x, y: start.y, i: columnAt(start.x, count), centre: start.y }
  return (x, y, write) => {
    const i = columnAt(x, count)
    let centre = y
    if (last) {
      const sample = (j, prior) => {
        if (x === last.x) return y === last.y ? prior : y
        const t = ((j + 0.5) / count - last.x) / (x - last.x)
        if (t <= 0) return prior
        return t >= 1 ? y : last.y + t * (y - last.y)
      }
      if (i !== last.i) {
        write(last.i, sample(last.i, last.centre))
        const step = Math.sign(i - last.i)
        for (let j = last.i + step; j !== i; j += step) write(j, sample(j))
      }
      centre = sample(i, last.centre)
    }
    write(i, y)
    last = { x, y, i, centre }
  }
}

export function stroke(s, m, keys, value = (v) => v) {
  const follow = columnStroke(keys.length)
  const update = (i, v) => s.update(m, keys[i], value(v))
  return (x, v) => follow(x, v, update)
}
