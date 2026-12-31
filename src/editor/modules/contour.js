import { scansContour, triggersContour, readsHits } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { div, row, mark, span } from '../fabric/elements.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { fmt } from '../fabric/parameter.js'
import { canvas, plotPoint, fill } from '../fabric/plot.js'
import { contour } from '../model/contour.js'
import { contourTarget } from '../model/route_motion.js'
import { clamp } from '../model/patch.js'
import { quarter } from '../model/timing.js'
import { editor, signal } from '../workspace/context.js'
import { choice, drag, number } from '../workspace/controls.js'
import { inputButton } from '../workspace/assignments.js'
import { live, trackScan } from '../workspace/live.js'
import { beatMenu } from './beats.js'
import { positionText, loopText, setLoop, togglePoint, contourActions } from './contour_actions.js'
import { read } from '../workspace/readout.js'
import { envelope } from './envelope.js'
import { triggerFields } from './trigger.js'
import { hitInput, launchControl } from './hit_input.js'

const y = (level) => 0.91 - 0.82 * level
const { heldWidth, sections, width, x } = contour

function hit(m, q) {
  let distance = 10,
    node
  for (const section of sections(m)) {
    for (const i of m.line[section].keys()) {
      const p = contour.point(m, section, i)
      const d = Math.hypot((x(m, p) - q.x) * q.w, (y(p.level) - q.y) * q.h)
      if (d > distance) continue
      distance = d
      node = p
    }
  }

  const split = heldWidth(m)
  const section = q.x <= split ? 'held' : 'release'
  const at = section === 'held' ? q.x / split : (q.x - split) / (1 - split)
  const level = clamp((0.91 - q.y) / 0.82)
  return { node, section, at, level, segment: contour.segment(m, section, at) }
}

function locate(plot, m, position) {
  const box = plot.getBoundingClientRect()
  const x = clamp((position.x - box.left) / box.width)
  const y = clamp((position.y - box.top) / box.height)
  const hitPoint = hit(m, { x, y, w: box.width, h: box.height })
  if (!position.shiftKey && hitPoint.section === 'held')
    hitPoint.at = contour.snap(m, hitPoint.at, box.width * heldWidth(m))
  return hitPoint
}

function loopMarker(plot, m) {
  const anchor = mark(span('loop-anchor'), 'Loop start · drag to a point')
  anchor.setAttribute('role', 'slider')
  anchor.tabIndex = 0
  anchor.setAttribute('aria-valuemin', 1)
  anchor.onkeydown = (event) => {
    const i = m.line.loop
    const end = m.line.held.length - 2
    const next = {
      ArrowLeft: i - 1,
      ArrowDown: i - 1,
      ArrowUp: i + 1,
      ArrowRight: i + 1,
      Home: 0,
      End: end
    }[event.key]
    if (typeof next !== 'number') return
    event.preventDefault()
    event.stopPropagation()
    setLoop(m, clamp(next, 0, end))
  }

  const spanLine = span('loop-range', anchor)
  plot.append(spanLine)
  return (start) => {
    spanLine.hidden = !contour.loops(m)
    spanLine.style.left = start * 100 + '%'
    spanLine.style.width = (heldWidth(m) - start) * 100 + '%'
    anchor.setAttribute('aria-valuemax', m.line.held.length - 1)
    anchor.setAttribute('aria-valuenow', m.line.loop + 1)
    anchor.setAttribute('aria-valuetext', loopText(m))
    anchor.title = 'Loop start ' + loopText(m)
  }
}

function guides(m) {
  const step = contour.grid(m)
  if (!step) return ''
  let path = ''
  for (let n = 1; n * step < 1 - 1e-8; n++) path += 'M' + n * step * heldWidth(m) * 360 + ' 0v100'
  return path
}

function paint(plot, m) {
  const marker = loopMarker(plot, m)
  const grid = plot.trace('contour-grid')
  const tint = plot.trace('loop-tint')
  const divide = plot.trace('gate-line')
  const shade = plot.trace('shade')
  const line = plot.trace()
  const handles = []
  const position = plot.handle('Position', 'locator')
  const scan = trackScan(plot, m, (point) => position(point?.x ?? -1, 0))
  live(plot, () => {
    const split = heldWidth(m)
    const start = m.line.held[m.line.loop].at * split * 360
    marker(start / 360)
    grid(guides(m))
    tint(contour.loops(m) ? `M${start} 0H${split * 360}V100H${start}Z` : '')
    divide(contour.releases(m) ? `M${split * 360} 0V100` : '')
    let path = '',
      count = 0
    contour.trace(m, (at, level, knot) => {
      if (knot) {
        const place = (handles[count++] ??= plot.handle())
        place(at, y(level))
      }
      path += plotPoint(at, y(level))
    })
    for (let i = count; i < handles.length; i++) handles[i](-1, 0)
    line(path)
    shade(fill(path))
    scan()
  })
  envelope.track(plot, m, (age, gate, info, beats) => {
    if (age < 0) return -1
    const split = heldWidth(m)
    if (!m.lift && gate != null && age > gate) {
      const progress = (age - gate) / signal(m, 'r', info.controls)
      return progress > 1 ? -1 : split + (1 - split) * progress
    }
    const held = gate == null ? age : Math.min(age, gate)
    return (
      split *
      math.contourPosition(
        (m.sync ? beats * quarter : held) / signal(m, 'time', info.controls),
        m.line.held[m.line.loop].at,
        m.mode
      )
    )
  })
}

function gestures(plot, m) {
  const edit = (fn) => editor.session.reshape(m, fn)
  const label = span('plot-reading')
  label.hidden = true
  plot.append(label)
  function show(node) {
    label.hidden = !node
    if (!node) return
    const target = contourTarget(editor.session, m)
    const text = target
      ? target.param.name + ' ' + target.param.format(target.value(node.level))
      : fmt(100 * node.level, 1) + '%'
    label.classList.toggle('left', x(m, node) > 0.55)
    label.textContent = positionText(m, node.section, node.at) + ' · ' + text
  }
  plot.addEventListener('pointermove', (e) => {
    if (!e.buttons) show(locate(plot, m, e).node)
  })
  plot.addEventListener('pointerleave', () => show())

  drag(
    plot,
    m.name,
    (q) => (q.ev.target.closest('.loop-anchor') ? { loop: true } : hit(m, q)),
    (q, { loop, node, segment }) => {
      if (loop) return setLoop(m, contour.nearestLoop(m.line, q.x / heldWidth(m)))
      const { dx, dy, fine } = q.travel(node ? undefined : 'y')
      if (node) {
        let at = node.at + dx / width(m, node.section)
        if (node.section === 'held' && !fine && Math.abs(q.dx * q.w) > 1)
          at = contour.snap(m, at, q.w * heldWidth(m))
        at = clamp(at, node.min, node.max)
        const level = clamp(node.level - dy / 0.82)
        const current = contour.point(m, node.section, node.index)
        if (current.at === at && current.level === level) return
        edit((line) => contour.move(line, node, at, level))
        show({ section: node.section, at, level })
        read(node.section === 'held' ? m.name : 'Release', label.textContent)
      } else {
        const bend = clamp(segment.bend - dy * 180, -100, 100)
        if ((m.line[segment.section][segment.index].bend ?? 0) === bend) return
        edit((line) => {
          line[segment.section][segment.index].bend = bend
        })
        read('Bend', fmt(bend, 1) + '%')
      }
    },
    () => {
      show()
      read()
    }
  )

  plot.ondblclick = (event) => {
    event.preventDefault()
    if (event.target.closest('.loop-anchor')) return
    togglePoint(m, locate(plot, m, event))
  }

  onContext(plot, (target, pos) => {
    if (editor.session.pending) return
    const marker = target.closest('.loop-anchor')
    if (!pos && !marker) return
    const hit = marker ? null : locate(plot, m, pos)
    return openCommands(marker || plot, m.name, contourActions(m, hit), pos)
  })
}

function controls(m) {
  const travel = row('pair', beatMenu(m, 'Travel'), number(m, 'time'))
  const release = live(number(m, 'r'), (n) => {
    n.hidden = !!m.lift
  })
  const lift = row('pair', choice(m, 'lift', { arrows: false }), release)
  const position = number(m, 'seek')
  const { button } = inputButton(m, 'seek', position, 'Input')
  const label = span('pair-name', 'Position')
  const input = row('contour-input', button, label, position)
  const edge = triggerFields(m)
  const fields = row('contour-fields', launchControl(m), travel, lift, input, edge, hitInput(m))
  return live(fields, () => {
    const scan = scansContour(m)
    const trigger = triggersContour(m)
    travel.hidden = scan
    lift.hidden = scan || trigger || readsHits(m)
    input.hidden = !scan && !trigger
    edge.hidden = !trigger
    label.hidden = !scan
  })
}

function contourEditor(m) {
  const plot = canvas('Double-click to add or remove a point', 'contour')
  paint(plot, m)
  gestures(plot, m)
  return div('contour-body', plot, controls(m))
}

export { contourEditor, controls as contourControls }
