import { div, span, mark } from './elements.js'

const ns = 'http://www.w3.org/2000/svg'
function svg(name, attrs = {}) {
  const n = document.createElementNS(ns, name)
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v)
  return n
}

function canvas(title, cls = '') {
  const plot = mark(div('plot ' + cls), title)
  const g = svg('svg', {
    viewBox: '0 0 360 100',
    preserveAspectRatio: 'none',
    'aria-hidden': true
  })
  plot.append(g)
  plot.svg = g

  // repeated meter frames can invalidate the whole plot even when nothing moved.
  plot.trace = (cls = 'main-line') => {
    const path = svg('path', { class: cls })
    g.append(path)
    const draw = (d) => {
      if (path.getAttribute('d') !== d) path.setAttribute('d', d)
    }
    return Object.assign(draw, { element: path })
  }
  plot.handle = (label, style = 'node') => {
    const point = typeof style === 'string' ? span(style) : style
    plot.append(point)
    if (typeof style === 'string') point.setAttribute('aria-hidden', 'true')
    if (label) point.dataset.name = label
    const move = (x, y) => {
      point.style.left = x * 100 + '%'
      point.style.top = y * 100 + '%'
      point.hidden = x < 0 || x > 1 || y < 0 || y > 1
    }
    return Object.assign(move, { element: point })
  }
  plot.text = (txt) => {
    let t = plot.querySelector('.legend')
    if (!t) {
      t = span('legend')
      plot.append(t)
    }
    if (t.textContent !== txt) t.textContent = txt
  }
  return plot
}

export function plotPoint(x, y, first = x === 0) {
  return (first ? 'M' : 'L') + (360 * x).toFixed(2) + ' ' + (100 * y).toFixed(2)
}

function curve(n, fn, x0 = 0, x1 = 1) {
  let d = ''
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n
    d += plotPoint(x, fn(x, i / n), !i)
  }
  return d
}

export function wavePath(a, fit = false) {
  const n = Math.min(720, a.length)
  let scale = 49
  if (fit) {
    let peak = 0
    for (let i = 0; i < a.length; ++i) peak = Math.max(peak, Math.abs(a[i]))
    if (peak) scale /= peak
  }
  let hi = '',
    lo = ''
  for (let i = 0; i < n; i++) {
    let min = 0,
      max = 0
    for (let j = Math.floor((i * a.length) / n); j < Math.floor(((i + 1) * a.length) / n); j++) {
      min = Math.min(min, a[j])
      max = Math.max(max, a[j])
    }
    const x = ((i * 360) / (n - 1)).toFixed(2)
    hi += 'L' + x + ' ' + (50 - max * scale).toFixed(2)
    lo = 'L' + x + ' ' + (50 - min * scale).toFixed(2) + lo
  }
  return 'M0 50' + hi + lo + 'Z'
}

const fill = (d) => d + ' L360 102 L0 102Z'

export { svg, canvas, curve, fill }
