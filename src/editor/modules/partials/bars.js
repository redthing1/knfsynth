import { div, span, cmd } from '../../fabric/elements.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import { fmt } from '../../fabric/parameter.js'
import { canvas, svg } from '../../fabric/plot.js'
import { clamp } from '../../model/patch.js'
import { val, editor } from '../../workspace/context.js'
import { live, activePlot } from '../../workspace/live.js'
import { listenAcross } from '../../workspace/listen_path.js'
import { read } from '../../workspace/readout.js'
import { drawBars } from '../drawing.js'
import { fieldIndex } from '../field.js'
import { regionPlot } from './region.js'
import { measure, data, state, frame, index, choose, height, number, values } from './state.js'

function actions(m, plot, iAt) {
  onContext(plot, (_, point) => {
    const box = plot.getBoundingClientRect()
    if (point) choose(m, iAt(clamp((point.x - box.left) / box.width)))
    const i = index(m)
    const { mode } = state(m)
    const f = fieldIndex(m)
    const edit = (label, apply) => cmd(label, () => editor.session.reshape(m, apply))
    const group = data(m).group
    const items = [
      edit((group[i] ? 'Remove from' : 'Add to') + ' group', (x) => (x.group[i] = 1 - group[i]))
    ]
    const tool = values[mode]
    if (tool) {
      items.push(edit('Reset ' + mode.toLowerCase(), (x) => tool.set(x, x.points[f], i, tool.home)))
      if (group.some(Boolean)) {
        const fill = (label, v) =>
          edit(label, (x) => {
            for (let j = 0; j < group.length; j++) if (group[j]) tool.set(x, x.points[f], j, v)
          })
        items.push(fill('Copy ' + mode.toLowerCase() + ' to group', tool.get(m, i)))
        if (mode === 'Ring') {
          items.push(fill('Ring group · 500 ms', 500))
          items.push(fill('Hold group', tool.home))
        }
      }
    }
    return openCommands(plot, 'Partial ' + number(i), items, point)
  })
}

export function barGraph(m) {
  const v = state(m),
    n = data(m).group.length
  const plot = canvas('Drag to draw · Shift for one bar · M to listen', 'bank-bars')
  const axis = div('bank-axis')
  axis.style.gridTemplateColumns = 'repeat(' + n + ',1fr)'
  const band = svg('rect', { width: 360 / n, height: 100, y: 0, class: 'partial-focus' })
  plot.svg.append(band)
  const bars = Array.from({ length: n }, (_, i) => {
    const bar = svg('rect', {
      x: (360 * (i + 0.12)) / n,
      width: (360 * 0.76) / n,
      class: 'column'
    })
    plot.svg.append(bar)
    axis.append(span('bar-tick', number(i)))
    return bar
  })
  const iAt = (x) => Math.min(n - 1, Math.floor(n * x))
  const pick = { at: iAt, current: () => index(m), select: (i) => choose(m, i) }
  listenAcross(plot, m, 'partial', pick)
  listenAcross(axis, m, 'partial', pick)
  actions(m, plot, iAt)
  const axisChoose = (e) => {
    const r = axis.getBoundingClientRect()
    choose(m, iAt(clamp((e.clientX - r.left) / r.width)))
  }
  axis.onpointerdown = (e) => {
    axisChoose(e)
    axis.setPointerCapture(e.pointerId)
  }
  axis.onpointermove = (e) => {
    if (axis.hasPointerCapture(e.pointerId)) axisChoose(e)
  }
  live(plot, () => {
    const x = data(m),
      f = frame(m),
      edit = values[v.mode]
    const bipolar = v.mode === 'Tune' || v.mode === 'Phase'
    plot.classList.toggle('bipolar', bipolar)
    plot.classList.toggle('group-mode', !edit)
    plot.classList.toggle('ring-mode', v.mode === 'Ring')
    const floor = bipolar ? 50 : 98
    for (let i = 0; i < n; i++) {
      const bar = bars[i]
      const h = edit ? edit.position(edit.get(m, i)) : height(f.levels[i])
      const top = 98 - 96 * h
      bar.setAttribute('y', Math.min(floor, top))
      bar.setAttribute('height', Math.max(0.85, Math.abs(floor - top)))
      bar.classList.toggle('upper', !!x.group[i])
      bar.classList.toggle('held', v.mode === 'Ring' && !x.rings?.[i])
    }
    band.setAttribute('x', (360 * index(m)) / n)
    for (const a of axis.querySelectorAll('.current')) a.classList.remove('current')
    axis.children[index(m)].classList.add('current')
  })
  const hover = (i) => {
    const field = values[v.mode]
    if (!field) return read('Partial ' + number(i), data(m).group[i] ? 'In group' : 'Outside group')
    const value = field.get(m, i)
    const text = field.format ? field.format(value) : fmt(value) + ' ' + field.unit
    read('Partial ' + number(i), v.mode === 'Level' && !frame(m).levels[i] ? 'Off' : text)
  }
  drawBars(m, plot, {
    label: 'Draw partials',
    count: n,
    select: (i) => choose(m, i),
    inspect: hover,
    brush(i) {
      const field = values[v.mode]
      if (!field) {
        const target = 1 - data(m).group[i]
        return { mask: true, value: () => target, set: (x, j, value) => (x.group[j] = value) }
      }
      const frame = fieldIndex(m)
      return {
        ...field,
        initial: field.get(m, i),
        set: (x, j, value) => field.set(x, x.points[frame], j, value)
      }
    }
  })
  const scale = plot.trace('ring-scaled')
  function follow({ weights, life }) {
    const x = data(m)
    let ticks = ''
    for (let i = 0; i < n; i++) {
      const bar = bars[i]
      if (!x.group[i]) {
        bar.style.removeProperty('opacity')
        continue
      }
      const opacity = String(Number((0.27 + 0.73 * weights[i]).toFixed(2)))
      if (bar.style.opacity !== opacity) bar.style.opacity = opacity
      if (v.mode !== 'Ring' || !x.rings?.[i] || weights[i] < 0.03 || life === 1) continue
      const bottom = 98 - 96 * clamp(values.Ring.position(x.rings[i] * life))
      ticks +=
        'M' +
        ((360 * (i + 0.12)) / n).toFixed(2) +
        ' ' +
        bottom.toFixed(2) +
        'h' +
        ((360 * 0.76) / n).toFixed(2)
    }
    scale(ticks)
  }
  const region = val(m, 'window') ? regionPlot(m, follow) : null
  if (!region && v.mode === 'Ring') {
    live(axis, () => follow(measure(m)))
    activePlot(axis, m, (info) => follow(measure(m, info)))
  }
  const content = div('bank-content', region, plot, axis)
  content.style.minWidth = n * 7 + 'px'
  const area = div('bank-scroll', content)
  area.onscroll = () => (v.left = area.scrollLeft)
  const observe = new ResizeObserver(() => {
    if (!area.isConnected) return observe.disconnect()
    const spacing = axis.clientWidth / n
    const interval = [1, 2, 4, 8].find((x) => x * spacing >= 27) || 8
    for (let i = 0; i < n; i++)
      axis.children[i].classList.toggle('numbered', (i + 1) % interval === 0 || i === 0)
    area.scrollLeft = v.left
  })
  observe.observe(area)
  return area
}
