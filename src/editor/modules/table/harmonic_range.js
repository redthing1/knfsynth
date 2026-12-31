import { menu } from '../../fabric/controls.js'
import { cmd, row, span } from '../../fabric/elements.js'
import { captureDrag } from '../../fabric/input.js'
import { canvas, svg } from '../../fabric/plot.js'
import { symbol } from '../../fabric/symbols.js'
import { amplitude, levelAt } from '../../model/harmonics.js'
import { clamp } from '../../model/patch.js'
import { editor } from '../../workspace/context.js'
import { live, refresh } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { harmonicAxis } from '../harmonic_axis.js'

const zooms = [16, 32, 64]

export function revealBand(v, [first, last]) {
  v.i = first
  v.last = last
  const width = last - first + 1
  v.size = zooms.find((n) => n >= Math.max(v.size || 32, width)) || zooms.at(-1)
  v.left = first - Math.floor(Math.max(0, v.size - width) / 2)
}

export function selectBand(v, a, b = a) {
  const first = Math.min(a, b)
  const last = Math.max(a, b)
  if (v.i === first && v.last === last) return
  v.i = first
  v.last = last
  refresh()
}

function slide(node, start, move) {
  let anchor
  const x = (ev) => {
    const box = node.getBoundingClientRect()
    return clamp((ev.clientX - box.left) / box.width)
  }
  node.onpointerdown = (ev) => {
    if (ev.button || ev.ctrlKey) return
    captureDrag(node, ev)
    anchor = start(x(ev), ev)
    move(x(ev), anchor)
    ev.preventDefault()
  }
  node.onpointermove = (ev) => {
    if (node.hasPointerCapture(ev.pointerId)) move(x(ev), anchor)
  }
}

export function numberStrip(v, count, inspect, group) {
  const strip = harmonicAxis(count, () => ({
    left: v.left,
    first: v.i,
    last: v.last,
    assigned: (h) => group && h >= group[0] && h <= group[1]
  }))
  strip.classList.add('harmonic-strip')
  const harmonic = (x) => v.left + Math.min(count - 1, Math.floor(x * count))
  slide(
    strip,
    (x, ev) => (ev.shiftKey ? v.i : harmonic(x)),
    (x, start) => {
      const h = harmonic(x)
      selectBand(v, start, h)
      if (h === start) inspect(h)
      else
        read(
          'Harmonics ' + v.i + '–' + v.last,
          (v.mode === 'Phase' ? 'Phase' : v.shape || 'Gain') + ' ↕'
        )
    }
  )
  return strip
}

function silhouette(wave, total) {
  const n = Math.min(240, total)
  let d = ''
  for (let i = 0; i < n; i++) {
    const a = 1 + Math.floor((i * total) / n),
      b = 1 + Math.floor(((i + 1) * total) / n)
    let top = 0
    for (let h = a; h < b; h++) top = Math.max(top, amplitude.position(levelAt(wave, h)))
    d += 'M' + ((360 * (i + 0.5)) / n).toFixed(2) + ' 100v-' + Math.round(100 * top)
  }
  return d
}

// the ruler always spans the whole wave. drag the window without changing
// the selection, or click a distant peak to jump straight to it.
export function navigator(v, count, total, wave, group) {
  if (total <= 16) return
  const rail = canvas('Drag to scroll through harmonics', 'harmonic-map')
  const draw = rail.trace('peaks')
  const cursor = svg('rect', { y: 0, height: 100, width: (360 * count) / total })
  if (group) {
    const [first, last] = group
    rail.svg.append(
      svg('rect', {
        class: 'group-range',
        x: (360 * (first - 1)) / total,
        y: 0,
        height: 100,
        width: Math.max(1, (360 * (last - first + 1)) / total)
      })
    )
  }
  rail.svg.append(cursor)
  slide(
    rail,
    (x) => {
      const k = Math.floor(x * total) - (v.left - 1)
      return k < 0 || k >= count ? Math.floor(count / 2) : k
    },
    (x, offset) => {
      v.left = clamp(1 + Math.floor(x * total) - offset, 1, total - count + 1)
      read('Harmonics', v.left + '–' + (v.left + count - 1) + ' / ' + total)
      refresh()
    }
  )
  const range = span()
  const options = () =>
    zooms
      .filter((n) => n < total * 2)
      .map((n) => {
        const size = Math.min(n, total)
        return {
          ...cmd(size + ' bars', () => {
            v.size = n
            v.left = clamp(v.i - Math.floor(size / 2), 1, total - size + 1)
            editor.redraw.editors()
          }),
          current: count === size
        }
      })
  const zoom = menu('Visible harmonics', options, range, 'key')
  zoom.append(symbol('down'))
  let cached
  return live(row('harmonic-navigation', rail, zoom), () => {
    const s = wave()
    if (s !== cached) {
      draw(silhouette(s, total))
      cached = s
    }
    cursor.setAttribute('x', ((v.left - 1) * 360) / total)
    range.textContent = v.left + '–' + (v.left + count - 1)
  })
}
