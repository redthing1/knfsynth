import { div, cmd } from '../../fabric/elements.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import { fmt } from '../../fabric/parameter.js'
import { canvas, svg } from '../../fabric/plot.js'
import { toggleRange } from '../../model/tone_group.js'
import { bank } from '../../model/bank.js'
import { clamp } from '../../model/patch.js'
import { val, editor } from '../../workspace/context.js'
import { drag } from '../../workspace/controls.js'
import { live, activePlot } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { barTop, drawBars } from '../drawing.js'
import { fieldIndex } from '../field.js'
import { harmonicAxis } from '../harmonic_axis.js'
import { ringItems } from '../ring.js'
import { range, rangeBrush } from './range.js'
import { regionPlot } from './region.js'
import { barScale } from './scale.js'
import { measure } from './playback.js'
import {
  data,
  state,
  frame,
  index,
  choose,
  reveal,
  height,
  number,
  values,
  listenPartials
} from './state.js'

function actions(m, plot, iAt) {
  onContext(plot, (_, point) => {
    const box = plot.getBoundingClientRect()
    if (point) choose(m, iAt(clamp((point.x - box.left) / box.width)))
    const i = index(m)
    const { mode } = state(m)
    const f = fieldIndex(m)
    const edit = (label, apply) => cmd(label, () => editor.session.reshape(m, apply))
    const x = data(m)
    const { group } = x
    const items = []
    if (mode === 'Level' || mode === 'Tune' || mode === 'Ring') {
      const region = measure(m)
      items.push(
        ...ringItems(m, i, {
          read: (j) => bank.copyRing(x, f, region, j),
          place: (ring) => bank.pasteRing(x, f, region, i, ring),
          frame: x.points.length > 1 ? x.points[f] : undefined,
          choose(j) {
            choose(m, j)
            reveal(m, j)
          }
        })
      )
    }
    items.push(
      edit((group[i] ? 'Remove from' : 'Add to') + ' group', (x) => (x.group[i] = 1 - group[i]))
    )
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
  const plot = canvas(
    'Drag to draw · Drag numbers to select · Shift for fine · M to listen',
    'bank-bars'
  )
  const axis = harmonicAxis(
    n,
    () => {
      const { group } = data(m)
      const { first, last } = range(v)
      return { left: 1, first: number(first), last: number(last), assigned: (h) => group[h - 1] }
    },
    'Drag to select partials · Shift to extend'
  )
  const scale = barScale(plot, m)
  const band = svg('rect', { width: 360 / n, height: 100, y: 0, class: 'partial-focus' })
  plot.svg.append(band)
  const bars = Array.from({ length: n }, (_, i) => {
    const bar = svg('rect', {
      x: (360 * (i + 0.12)) / n,
      width: (360 * 0.76) / n,
      class: 'column'
    })
    plot.svg.append(bar)
    return bar
  })
  const iAt = (x) => Math.min(n - 1, Math.floor(n * x))
  listenPartials(plot, m, iAt)
  listenPartials(axis, m, iAt)
  actions(m, plot, iAt)
  drag(
    axis,
    null,
    ({ x, ev }) => {
      const start = ev.shiftKey ? v.anchor : iAt(x)
      choose(m, iAt(x), start)
      return { start }
    },
    ({ x }, { start }) => choose(m, iAt(x), start)
  )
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
      const top = barTop(h)
      bar.setAttribute('y', Math.min(floor, top))
      bar.setAttribute('height', Math.max(0.85, Math.abs(floor - top)))
      bar.classList.toggle('upper', !!x.group[i])
      bar.classList.toggle('held', v.mode === 'Ring' && !x.rings?.[i])
    }
    const { first, last } = range(v)
    band.setAttribute('x', (360 * first) / n)
    band.setAttribute('width', (360 * (last - first + 1)) / n)
    plot.classList.toggle('has-range', first !== last)
    if (!region && v.mode === 'Ring') follow(measure(m))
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
    select(i) {
      const { first, last } = range(v)
      if (v.mode === 'Group' || i < first || i > last) choose(m, i)
    },
    tap: (i) => choose(m, i),
    inspect: hover,
    brush(i) {
      const field = values[v.mode]
      if (!field) return toggleRange(data(m), i)
      if (v.i !== v.anchor) return rangeBrush(m)
      const frame = fieldIndex(m)
      return {
        ...field,
        initial: field.get(m, i),
        set: (x, j, value) => field.set(x, x.points[frame], j, value)
      }
    }
  })
  const scaled = plot.trace('ring-scaled')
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
      const bottom = barTop(clamp(values.Ring.position(x.rings[i] * life)))
      ticks +=
        'M' +
        ((360 * (i + 0.12)) / n).toFixed(2) +
        ' ' +
        bottom.toFixed(2) +
        'h' +
        ((360 * 0.76) / n).toFixed(2)
    }
    scaled(ticks)
  }
  const region = val(m, 'window') ? regionPlot(m, follow) : null
  if (!region && v.mode === 'Ring') {
    activePlot(plot, m, (info) => follow(measure(m, info)))
  }
  const content = div('bank-content', scale, region, plot, axis)
  content.style.setProperty('--bars', n * 7 + 'px')
  const area = div('bank-scroll', content)
  area.onscroll = () => (v.left = area.scrollLeft)
  requestAnimationFrame(() => (area.scrollLeft = v.left))
  return { area, bars: plot }
}
