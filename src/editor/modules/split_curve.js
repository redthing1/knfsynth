import { effectTaps } from '../../knf/patch/catalog.js'
import { plotPoint } from '../fabric/plot.js'
import { editor } from '../workspace/context.js'
import { listenAcross } from '../workspace/listen_path.js'

// Both splits are complementary in power. The curve divides the gold
// share below it from the blue share above it at each frequency.
export function splitCurve(plot, stage, pick) {
  const upper = plot.trace('gaps')
  const lower = plot.trace('stripes')
  const line = plot.trace()
  const sides = effectTaps.parallel
  const monitor = () => {
    const s = editor.session
    return s.monitor === stage.id ? sides.indexOf(s.band) : -1
  }

  let grid, height
  function side(x, y) {
    if (pick) {
      y *= plot.clientHeight / plot.svg.clientHeight
      if (y >= 1) return pick(x)
    }
    const i = grid.findIndex((u) => u >= x)
    if (i < 0) return 1
    if (!i) return y >= height[0] ? 0 : 1
    const t = (x - grid[i - 1]) / (grid[i] - grid[i - 1])
    return y >= height[i - 1] * (1 - t) + height[i] * t ? 0 : 1
  }
  listenAcross(plot, stage, sides, { at: side, current: () => Math.max(0, monitor()) })

  function draw(x, curve) {
    grid = x
    height = []
    let path = ''
    for (const [i, u] of x.entries()) {
      const power = curve[2 * i] ** 2 + curve[2 * i + 1] ** 2
      height[i] = 0.94 - 0.88 * power
      path += plotPoint(u, height[i], !i)
    }
    upper(path && path + 'V0H0Z')
    lower(path && path + 'V100H0Z')
    line(path)
  }
  function highlight() {
    const side = String(monitor() + 1)
    if (plot.dataset.side !== side) plot.dataset.side = side
  }
  return { draw, highlight }
}
