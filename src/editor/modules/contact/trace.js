import { clamp } from '../../model/patch.js'

const height = (hz) => clamp(Math.log2(20000 / Math.max(20, hz)) / 10, 0.045, 0.955)
const xy = (x, y) => (x * 360).toFixed(2) + ' ' + (y * 100).toFixed(2)

export function contactTrace(g, timed) {
  const edge = g.trace('contact-width')
  const middle = g.trace('contact-line')
  const start = g.trace('contact-start')
  const dot = g.handle()
  const elements = [edge.element, middle.element, start.element, dot.element]

  function draw(p, span) {
    const { level, width, steps, samples, at, rise, decay, sweep } = p
    const mid = [],
      up = [],
      down = [],
      trajectory = [{ x: at / span, y: height(samples[2]) }]
    for (let j = 0; j <= steps; j++) {
      const t = j / steps
      const x = (at + rise + t * decay) / span
      const pitch = Math.min(steps, ((t * decay) / sweep) * steps)
      const k = Math.min(steps - 1, Math.floor(pitch))
      const hz = samples[k * 3 + 2] + (samples[k * 3 + 5] - samples[k * 3 + 2]) * (pitch - k)
      const y = height(hz)
      const half =
        Math.sqrt(samples[j * 3 + 1] * Math.abs(level)) *
        (0.065 + Math.min(0.26, (0.25 * width) / hz))
      if (!j) {
        const onset = xy(at / span, y)
        up.push(onset)
        down.push(onset)
        mid.push(onset)
      }
      up.push(xy(x, y - half))
      down.push(xy(x, y + half))
      mid.push(xy(x, y))
      trajectory.push({ x, y })
    }
    for (const el of elements) el.classList.toggle('noise', !!width)
    start(timed ? 'M' + xy(at / span, 0.035) + 'v14' : '')
    dot((at + rise) / span, height(samples[2]))
    edge('M' + up.join('L') + 'L' + down.reverse().join('L') + 'Z')
    middle(level ? 'M' + mid.join('L') : '')
    return { trajectory, at, tail: rise + decay }
  }
  function select(chosen) {
    for (const el of elements) el.classList.toggle('chosen', chosen)
  }
  return { draw, select }
}
