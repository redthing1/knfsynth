import { div, mark, span } from '../fabric/elements.js'
import { clamp } from '../model/patch.js'
import { live } from '../workspace/live.js'

// keep the selected harmonic readable between the regular ticks.
// labels can move inward at the ends, but the shading stays on its bar.
export function harmonicAxis(count, view) {
  const ticks = Array.from({ length: count }, () => span('bar-tick', span('')))
  const strip = mark(div('bank-axis', ticks), 'Drag numbers to group bars · Shift to extend')
  strip.style.gridTemplateColumns = 'repeat(' + count + ',1fr)'
  let width = 0
  const observe = new ResizeObserver(([entry]) => {
    if (!strip.isConnected) return observe.disconnect()
    width = entry.contentRect.width
    strip.reactive()
  })
  observe.observe(strip)
  return live(strip, () => {
    if (!width) return
    const { left, first, last = first, assigned } = view()
    const step = width / count
    const space = left + count > 100 ? 25 : 19
    const interval = [1, 2, 4, 8, 16].find((n) => n * step >= space) || 32
    const centre = (h) => (h - left + 0.5) * step
    const pos = (h) => {
      const edge = 1 + String(h).length * 3.6
      return clamp(centre(h), edge, width - edge)
    }
    const labels = new Map()
    function label(h) {
      if (h < left || h >= left + count) return
      const x = pos(h)
      for (const near of labels.values()) if (Math.abs(x - near) < space) return
      labels.set(h, x)
    }
    label(first)
    label(last)
    label(1)
    for (let h = left; h < left + count; h++) if (h % interval === 0) label(h)

    for (let i = 0; i < count; i++) {
      const h = left + i
      const tick = ticks[i]
      tick.classList.toggle('chosen', h >= first && h <= last)
      tick.classList.toggle('assigned', !!assigned?.(h))
      const text = tick.firstChild
      const x = labels.get(h)
      const number = x !== undefined ? String(h) : ''
      if (text.textContent !== number) text.textContent = number
      const offset = number && x !== centre(h) ? 'translateX(' + (x - centre(h)) + 'px)' : ''
      if (text.style.transform !== offset) text.style.transform = offset
    }
  })
}
