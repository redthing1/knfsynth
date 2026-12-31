import { incoming, motionSource } from './patch.js'

const edge = (v) => (v <= 1e-8 ? 0 : v >= 100 - 1e-8 ? 1 : -1)
const letters = ['A', 'B']

function blend(value, digits, names) {
  const label = (names ?? letters)[edge(value)]
  if (label) return label
  const b = Number(value.toFixed(digits))
  const a = Number((100 - b).toFixed(digits))
  return names ? names[0] + ' ' + a + '% · ' + names[1] + ' ' + b + '%' : a + '/' + b
}

// A bare number still sets the amount of B.
export const blendEntry = {
  format: (v) => blend(v, 2),
  compact: (v) => blend(v, 0),
  parse(text) {
    const word = text.trim().toUpperCase()
    if (word === 'A') return 0
    if (word === 'B') return 100
    const pair = word.match(/^(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)$/)
    if (!pair) return
    const a = Number(pair[1])
    const b = Number(pair[2])
    return (100 * b) / (a + b)
  }
}

function inputName(s, m, i) {
  if (m.kind === 'parallel') {
    const lanes = m.lanes.filter((lane) => s.val(lane, 'input') === i + 1)
    if (lanes.length === 1) return lanes[0].name
  }
  if (m.kind === 'body') {
    const mode = s.val(m, 'partner') && i ? 'partner' : 'mode'
    return s.param(m, mode).format()
  }
  if (m.kind === 'combine') {
    const links = incoming(s.p, m.id, i ? 'right' : 'left')
    if (links.length === 1) return motionSource(s.byId.get(links[0].from))?.name
  }
}

// Reachable extremes needn't be the ends of the fader. Keep the middle
// optional so drawing and pasting a continuous sweep still works.
export function blendScale(s, m, centre) {
  const a = inputName(s, m, 0)
  const b = inputName(s, m, 1)
  const names = a && b && a !== b ? [a, b] : undefined
  const inside = Math.abs(centre) < 100 - 1e-8
  return {
    positions: inside ? [-100, centre, 100] : [-100, 100],
    snap: (y) => (inside && Math.abs(y - centre) <= 5 ? centre : y),
    describe: (v) => blend(v, 1, names ?? letters),
    hint: (v) => names && (names[edge(v)] || names.join(' + '))
  }
}
