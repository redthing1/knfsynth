import { $, span } from './elements.js'

// A turn is a 300-degree sweep with a 60-degree open sector.
const angle = (f) => (f - 0.5) * 300
function point(f, radius) {
  const a = (angle(f) * Math.PI) / 180
  return [36 + radius * Math.sin(a), 36 - radius * Math.cos(a)]
}

const graduations = Array.from({ length: 21 }, (_, i) => {
  const at = (r) => point(i / 20, r).map((n) => n.toFixed(2))
  return `M${at(37)}L${at(i % 5 ? 42 : 45)}`
}).join('')

function arc(start, end, radius = 32.6) {
  const [a, b] = start < end ? [start, end] : [end, start]
  if (b - a < 0.0001) return ''
  return `M${point(a, radius)}A${radius} ${radius} 0 ${b - a > 0.6 ? 1 : 0} 1 ${point(b, radius)}`
}
// The index and sweep share one vector coordinate system, including on small dials.
function dial(face, origin, accent) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 72 72')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('fill', 'none')
  function add(cls, d = '', parent = svg) {
    const p = document.createElementNS(ns, 'path')
    p.setAttribute('class', cls)
    p.setAttribute('d', d)
    parent.append(p)
    return p
  }
  const light = face === 'ivory'
  if (light && !accent) add('kf-ticks', graduations)
  if (!light) add('kf-track', arc(0, 1))
  const line = !light || accent ? add('kf-arc') : null
  if (accent) line.style.setProperty('--kf-source', accent)
  const hand = document.createElementNS(ns, 'g')
  svg.append(hand)
  add('kf-pointer', light ? 'M36 14V30.5' : 'M36 18V29', hand)
  if (light) add('kf-tip', 'M36 1L39.7 6L39 25H33L32.3 6Z', hand)
  return {
    svg,
    paint(f) {
      hand.setAttribute('transform', `rotate(${angle(f)} 36 36)`)
      if (line) line.setAttribute('d', arc(origin, f))
    }
  }
}

// all positions use the same normalization and rotation as the control.
function indicator(control) {
  const cap = $('.kf-dial', control)
  const surface = cap || $('.kf-rail', control)
  if (!surface) return
  const current = span('kf-travel')
  current.hidden = true
  surface.append(current)
  const fraction = (value) => control.parameter.fraction(value)
  function show(value) {
    current.hidden = value == null
    if (current.hidden) return
    const position = fraction(value)
    if (cap) current.style.transform = 'rotate(' + angle(position) + 'deg)'
    else current.style.setProperty('--position', position * 100 + '%')
  }

  function range(index) {
    if (cap) {
      const svg = $('svg', cap)
      const path = document.createElementNS(svg.namespaceURI, 'path')
      path.setAttribute('class', 'kf-range')
      svg.append(path)
      const outside = control.classList.contains('ivory')
      const radius = (outside ? 38.5 : 32.6) + Math.min(index, 1) * 4
      return {
        element: path,
        draw(low, high) {
          path.setAttribute('d', arc(fraction(low), fraction(high), radius))
        }
      }
    }

    const line = span('kf-range')
    line.style.setProperty('--row', Math.min(index, 1))
    surface.append(line)
    return {
      element: line,
      draw(low, high) {
        line.style.setProperty('--first', fraction(low) * 100 + '%')
        line.style.setProperty('--last', fraction(high) * 100 + '%')
      }
    }
  }
  return { surface, current, show, range }
}

export { dial, indicator }
