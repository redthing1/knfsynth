import { clamp } from './patch.js'

// rough landmarks in Hz for a continuous trip across two resonances.
export const vowels = [
  { name: 'oo', first: 310, second: 880 },
  { name: 'oh', first: 520, second: 890 },
  { name: 'ah', first: 760, second: 1160 },
  { name: 'eh', first: 530, second: 1830 },
  { name: 'ee', first: 280, second: 2340 }
]

export function vowelAt(position) {
  const t = clamp(position, 0, vowels.length - 1)
  const i = Math.min(Math.floor(t), vowels.length - 2)
  const a = vowels[i],
    b = vowels[i + 1]
  const along = (key) => a[key] * (b[key] / a[key]) ** (t - i)
  const cut = along('first')
  return { cut, ratio: along('second') / cut }
}

// the knobs transpose the pair and set its interval. a handle moves
// one peak, stopping when its partner would have to move with it.
export function moveFormant(cut, ratio, moveSecond) {
  const first = cut.value
  const second = first * ratio.value
  const start = cut.fraction(moveSecond ? second : first)
  return (dx) => {
    const hz = cut.at(start + dx)
    if (moveSecond) return { cut: first, ratio: ratio.clamp(hz / first) }
    const at = clamp(hz, second / ratio.max, second / ratio.min)
    return { cut: at, ratio: second / at }
  }
}
