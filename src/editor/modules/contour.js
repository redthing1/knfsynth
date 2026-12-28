import { math } from '../../host/wasm/module.js'
import { limits } from '../../knf/patch/catalog.js'
import { cmd, div, row, mark, span } from '../fabric/elements.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { fmt, ms } from '../fabric/parameter.js'
import { canvas, curve, fill } from '../fabric/plot.js'
import { contour } from '../model/contour.js'
import { clamp } from '../model/patch.js'
import { editor, signal } from '../workspace/context.js'
import { choice, drag, pair } from '../workspace/controls.js'
import { live } from '../workspace/live.js'
import { ask } from '../workspace/messages.js'
import { read } from '../workspace/readout.js'
import { envelope } from './envelope.js'

// keep a short release editable even when travel lasts many seconds.
// time view shows both parts of the shape on the actual clock.
const split = 0.69
const y = (level) => 0.91 - 0.82 * level
const sections = ['held', 'release']
const width = (section) => (section === 'held' ? split : 1 - split)
const x = (p) => (p.section === 'held' ? 0 : split) + p.at * width(p.section)
const duration = (m, section) => (section === 'held' ? m.time : m.r)

function hit(m, q) {
  let distance = 10,
    node
  for (const section of sections) {
    for (const i of m.line[section].keys()) {
      const p = contour.point(m, section, i)
      const d = Math.hypot((x(p) - q.x) * q.w, (y(p.level) - q.y) * q.h)
      if (d > distance) continue
      distance = d
      node = p
    }
  }

  const section = q.x <= split ? 'held' : 'release'
  const at = section === 'held' ? q.x / split : (q.x - split) / (1 - split)
  const level = clamp((0.91 - q.y) / 0.82)
  return { node, section, at, level, segment: contour.segment(m, section, at) }
}

function locate(plot, m, position) {
  const box = plot.getBoundingClientRect()
  const x = clamp((position.x - box.left) / box.width)
  const y = clamp((position.y - box.top) / box.height)
  return hit(m, { x, y, w: box.width, h: box.height })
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
    spanLine.hidden = !m.mode
    spanLine.style.left = start * 100 + '%'
    spanLine.style.width = (split - start) * 100 + '%'
    anchor.setAttribute('aria-valuemax', m.line.held.length - 1)
    anchor.setAttribute('aria-valuenow', m.line.loop + 1)
    anchor.setAttribute('aria-valuetext', ms(m.line.held[m.line.loop].at * m.time))
  }
}

function setLoop(m, index) {
  if (index === m.line.loop) return
  editor.session.reshape(m, (line) => {
    line.loop = index
  })
  read('Loop start', ms(m.line.held[index].at * m.time))
}

function paint(plot, m) {
  const marker = loopMarker(plot, m)
  const tint = plot.trace('loop-tint')
  const divide = plot.trace('gate-line')
  const shade = plot.trace('shade')
  const line = plot.trace()
  const handles = []
  live(plot, () => {
    const start = m.line.held[m.line.loop].at * split * 360
    marker(start / 360)
    tint(m.mode ? `M${start} 0H${split * 360}V100H${start}Z` : '')
    divide(`M${split * 360} 0V100`)
    const d = math.traceContour(m, (sample) => {
      let path = '',
        last = 0,
        count = 0
      for (const section of sections) {
        for (const i of m.line[section].keys()) {
          const p = contour.point(m, section, i)
          const end = x(p)
          const place = (handles[count++] ??= plot.handle())
          place(end, y(p.level))
          if (!end) continue

          const t0 = section === 'held' ? 0 : m.time
          const t1 = t0 + p.at * duration(m, section)
          const dt = ((end - last) * duration(m, section)) / width(section)
          const piece = curve(36, (_, u) => y(sample(t1 - (1 - u) * dt, m.time)), last, end)
          path += path ? piece.replace('M', 'L') : piece
          last = end
        }
      }
      for (let i = count; i < handles.length; i++) handles[i](-1, 0)
      return path
    })
    line(d)
    shade(fill(d))
  })
  envelope.track(plot, m, (age, gate, info) => {
    if (age < 0) return -1
    if (gate != null && age > gate) {
      const progress = (age - gate) / signal(m, 'r', info.controls)
      return progress > 1 ? -1 : split + (1 - split) * progress
    }
    return (
      split *
      math.contourPosition(
        age / signal(m, 'time', info.controls),
        m.line.held[m.line.loop].at,
        m.mode
      )
    )
  })
}

function gestures(plot, m) {
  const edit = (fn) => editor.session.reshape(m, fn)
  const insert = ({ section, at, level }) =>
    edit((line) => contour.insert(line, section, at, level))
  const remove = (node) => edit((line) => contour.remove(line, node))

  drag(
    plot,
    m.name,
    (q) => (q.ev.target.closest('.loop-anchor') ? { loop: true } : hit(m, q)),
    (q, { loop, node, segment }) => {
      if (loop) return setLoop(m, contour.nearestLoop(m.line, q.x / split))
      const scale = q.ev.shiftKey ? 0.1 : 1
      if (node) {
        const at = clamp(node.at + (q.dx * scale) / width(node.section), node.min, node.max)
        const level = clamp(node.level - (q.dy * scale) / 0.82)
        const current = contour.point(m, node.section, node.index)
        if (current.at === at && current.level === level) return
        edit((line) => contour.move(line, node, at, level))
        read(
          node.section === 'held' ? m.name : 'Release',
          ms(at * duration(m, node.section)) + ' · ' + fmt(100 * level, 1) + '%'
        )
      } else {
        const bend = clamp(segment.bend - q.dy * scale * 180, -100, 100)
        if ((m.line[segment.section][segment.index].bend ?? 0) === bend) return
        edit((line) => {
          line[segment.section][segment.index].bend = bend
        })
        read('Bend', fmt(bend, 1) + '%')
      }
    },
    () => read()
  )

  plot.ondblclick = (event) => {
    event.preventDefault()
    if (event.target.closest('.loop-anchor')) return
    const hit = locate(plot, m, { x: event.clientX, y: event.clientY })
    if (hit.node) remove(hit.node)
    else insert(hit)
  }

  onContext(plot, (_, pos) => {
    if (!pos || editor.session.pending) return
    const hit = locate(plot, m, pos)
    const { node, section, segment } = hit
    const options = []
    const enter = (label, initial, apply) =>
      options.push(
        cmd(label + '…', () => {
          ask(label, String(Number(initial.toFixed(4))), (text) => {
            const n = Number(text)
            if (Number.isFinite(n)) edit((line) => apply(line, n))
          })
        })
      )
    if (node) {
      if (m.mode && node.canLoop && m.line.loop !== node.index)
        options.push(
          cmd('Start loop here', () =>
            edit((line) => {
              line.loop = node.index
            })
          )
        )
      enter('Level (%)', node.level * 100, (line, n) => contour.move(line, node, node.at, n / 100))
      if (node.min !== node.max) {
        const period = duration(m, node.section)
        enter('Position (ms)', node.at * period, (line, n) =>
          contour.move(line, node, n / period, node.level)
        )
      }
      if (node.canRemove) options.push(cmd('Remove point', () => remove(node)))
    } else if (m.line[section].length < limits.frames) {
      options.push(cmd('Add point', () => insert(hit)))
    }
    const part = node ?? segment
    if (part.at > 0) {
      enter('Bend (%)', part.bend, (line, n) => {
        line[part.section][part.index].bend = clamp(n, -100, 100)
      })
      if (part.bend)
        options.push(
          cmd('Straighten', () =>
            edit((line) => {
              line[part.section][part.index].bend = 0
            })
          )
        )
    }
    return openCommands(plot, m.name, options, pos)
  })
}

function controls(m) {
  return row('contour-fields', choice(m, 'mode', { arrows: false }), pair(m, 'time'), pair(m, 'r'))
}

function contourEditor(m) {
  const plot = canvas(
    'Drag to shape · double-click to add or remove · right-click for values',
    'contour'
  )
  paint(plot, m)
  gestures(plot, m)
  return div('contour-body', plot, controls(m))
}

export { contourEditor, controls as contourControls }
