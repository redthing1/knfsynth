import { clamp } from '../model/patch.js'
import { plotPoint } from '../fabric/plot.js'

// sample both sides of the crest, including very short attacks.
export function grainOutline(peak, visit, lo = 0, hi = 1) {
  for (let i = 0; i <= 24; ++i) {
    const t = clamp(i < 12 ? (peak * i) / 12 : peak + ((1 - peak) * (i - 12)) / 12, lo, hi)
    const phase = t < peak ? t / peak : (1 - t) / (1 - peak)
    visit(t, Math.sin(Math.PI * 0.5 * phase) ** 2, i === 0)
  }
}

// show the part of the recording read by a grain. a window crossing
// either edge continues at the opposite end of the cut.
export function grainWindow(a, b, at, length, peak, flat = false) {
  if (a === b) return ''
  const width = length / Math.abs(b - a)
  if (width >= 1) return 'M' + 360 * a + ' 0H' + 360 * b + 'V100H' + 360 * a + 'Z'
  const offset = (at - a) / (b - a) - width * peak
  let path = ''
  for (let lap = Math.floor(offset); lap < offset + width; ++lap) {
    const lo = Math.max(0, (lap - offset) / width)
    const hi = Math.min(1, (lap + 1 - offset) / width)
    if (flat) {
      const x = (t) => 360 * (a + (b - a) * (offset + t * width - lap))
      path += 'M' + x(lo) + ' 0H' + x(hi) + 'V100H' + x(lo) + 'Z'
      continue
    }
    let back = ''
    grainOutline(
      peak,
      (t, amplitude, first) => {
        const x = a + (b - a) * (offset + t * width - lap)
        const height = 0.47 * amplitude
        path += plotPoint(x, 0.5 - height, first)
        back = plotPoint(x, 0.5 + height, false) + back
      },
      lo,
      hi
    )
    path += back + 'Z'
  }
  return path
}
