// Resonator drawings with no selection use the whole body. Partials always
// store their group explicitly.
export const groupOf = (drawing) => drawing.group ?? drawing.levels.map(() => 1)

function setGroup(drawing, group) {
  if (drawing.levels && !group.includes(0)) delete drawing.group
  else drawing.group = group
}

export function toggleRange(drawing, i) {
  const target = 1 - groupOf(drawing)[i]
  return {
    mask: true,
    value: () => target,
    set: (x, j, value) => {
      const group = groupOf(x)
      group[j] = value
      setGroup(x, group)
    }
  }
}

const odd = (i) => 1 - (i % 2)
const even = (i) => i % 2
const multiple = (i, divisor) => +((i + 1) % divisor === 0)

export function groupName(drawing) {
  const group = groupOf(drawing)
  const count = group.reduce((n, on) => n + on, 0)
  if (!count) return 'None'
  if (count === group.length) return 'All'

  const first = group.indexOf(1) + 1
  const last = group.lastIndexOf(1) + 1
  if (count === 1) return 'Only ' + first
  if (last - first + 1 === count) return first + '–' + last
  if (group.every((on, i) => on === even(i))) return 'Even'
  if (group.every((on, i) => on === odd(i))) return 'Odd'
  if (group.every((on, i) => on === multiple(i, first))) return '×' + first
  return count + ' of ' + group.length
}

export function mask(x, mode, index, end = index) {
  const group = groupOf(x)
  const selected = {
    All: () => 1,
    None: () => 0,
    Invert: (i) => 1 - group[i],
    Odd: odd,
    Even: even,
    Above: (i) => +(i >= index),
    Below: (i) => +(i <= index),
    One: (i) => +(i === index),
    Range: (i) => +(i >= Math.min(index, end) && i <= Math.max(index, end)),
    Multiples: (i) => multiple(i, index + 1)
  }[mode]
  setGroup(
    x,
    group.map((_, i) => selected(i))
  )
}
