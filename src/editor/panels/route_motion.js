import { cmd, row, div, span } from '../fabric/elements.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { routeMotion } from '../model/route_motion.js'
import { editor, get, param, part } from '../workspace/context.js'
import { drag } from '../workspace/controls.js'
import { live, refresh, trackContourInput, triggerAge } from '../workspace/live.js'
import { ask, say } from '../workspace/messages.js'
import { read } from '../workspace/readout.js'

function scale(model) {
  const { low, high, span } = model
  const height = span / 0.76
  const centre = (high + low) / 2
  return { height, y: (n) => 0.5 - (n - centre) / height }
}

export function motionPlot(link, source) {
  const s = editor.session
  const target = param(get(link.to), link.key)
  const role = source.id === link.from ? 'Depth' : 'Via'
  const name = get(link.to).name + ' · ' + target.name + ' from ' + source.name + ' alone'
  const plot = canvas(name + ' · drag ' + role + ' or double-click to enter a value', 'travel')
  const zero = plot.trace('base-line')
  const gate = plot.trace('gate-line')
  const ghost = plot.trace('base-line')
  const line = plot.trace()
  const handle = plot.handle(role)
  const high = span(''),
    actual = span('motion-now'),
    low = span('')
  const view = row('route-curve route-motion', plot, div('motion-range', high, actual, low))
  const current = () => routeMotion(s, link, source)
  const owner = part(link.to)
  let active, model, y, dot, guide
  const scan = trackContourInput(plot, source, (point, info) => {
    const now = info && triggerAge(info, owner) < 0 ? null : model?.reading(point)
    const text = now ? target.format(now.value) : ''
    const end = text === high.textContent || text === low.textContent
    high.classList.toggle('motion-now', !!now && text === high.textContent)
    low.classList.toggle('motion-now', !!now && text === low.textContent)
    const middle = end ? '' : text
    if (actual.textContent !== middle) actual.textContent = middle
    // with a variable via, the sounding point lies between the two traces.
    if (now && model.secondary) guide ??= plot.handle('Position', 'locator')
    guide?.(now && model.secondary ? now.x : -1, 0)
    if (!now) return dot?.(-1, 0)
    dot ??= plot.handle('Position', 'sounding')
    dot(now.x, y(now.offset))
  })

  live(plot, () => {
    model = current()
    y = (active || scale(model)).y
    let path = '',
      faint = ''
    for (const { x, main, other } of model.samples) {
      path += plotPoint(x, y(main))
      if (model.secondary) faint += plotPoint(x, y(other))
    }
    zero('M0 ' + y(0) * 100 + 'h360')
    gate(model.gate === 1 ? '' : 'M' + model.gate * 360 + ' 0v100')
    ghost(faint)
    line(path)
    const peak = model.peak
    handle(peak.slope ? peak.x : -1, y(peak.offset))
    const top = target.format(model.value(model.high))
    const bottom = target.format(model.value(model.low))
    high.textContent = top
    low.textContent = top === bottom ? '' : bottom
    scan?.()
  })

  drag(
    plot,
    role,
    () => {
      const model = current()
      if (!model.peak.slope) return false
      active = scale(model)
      // a clipped destination should move as soon as the drag comes back into range.
      const depth = model.depth(model.edge(model.amount))
      return { model, depth }
    },
    (q, state) => {
      const { model } = state
      const { stepY } = q.travel('y')
      if (!stepY) return
      state.depth -= (stepY * active.height) / model.peak.slope
      s.update(link, model.key, state.depth)
      state.depth = s.val(link, model.key)
      read(target.name, target.format(model.edge(state.depth)))
    },
    () => {
      active = null
      refresh()
      read()
    }
  )

  function enter() {
    const model = current()
    if (!model.peak.slope) return say('No movement')
    ask(target.name + ' at handle', target.format(model.edge(model.amount)), (text) => {
      const value = target.parse(text)
      if (!Number.isFinite(value)) return say('Enter ' + target.name)
      const depth = model.depth(target.clamp(value))
      s.update(link, model.key, depth)
      const result = model.edge(s.val(link, model.key))
      if (target.format(result) !== target.format(value))
        say(target.name + ' · ' + target.format(result))
    })
  }
  plot.ondblclick = enter
  onContext(plot, (_, pos) =>
    openCommands(plot, target.name, [cmd('Set target at handle…', enter)], pos)
  )
  return view
}
