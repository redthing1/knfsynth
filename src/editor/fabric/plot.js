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
    return (d) => {
      if (path.getAttribute('d') !== d) path.setAttribute('d', d)
    }
  }
  plot.handle = (label, style = 'node') => {
    const point = span(style)
    plot.append(point)
    point.setAttribute('aria-hidden', 'true')
    if (label) point.dataset.name = label
    return (x, y) => {
      point.style.left = x * 100 + '%'
      point.style.top = y * 100 + '%'
      point.hidden = x < 0 || x > 1 || y < 0 || y > 1
    }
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

function curve(n, fn, x0 = 0, x1 = 1) {
  let d = ''
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n
    d += (i ? 'L' : 'M') + (360 * x).toFixed(2) + ' ' + (100 * fn(x, i / n)).toFixed(2)
  }
  return d
}

const fill = (d) => d + ' L360 102 L0 102Z'

export { svg, canvas, curve, fill }
