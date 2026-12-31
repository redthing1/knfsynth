import { limits, scansContour } from '../../knf/patch/catalog.js'
import { cmd } from '../fabric/elements.js'
import { fmt, ms } from '../fabric/parameter.js'
import { contour } from '../model/contour.js'
import { contourTarget } from '../model/route_motion.js'
import { clamp } from '../model/patch.js'
import { beatUnits } from '../model/timing.js'
import { editor } from '../workspace/context.js'
import { motionClipboard } from '../workspace/motion_clipboard.js'
import { ask, say } from '../workspace/messages.js'
import { read } from '../workspace/readout.js'

export const stamp = (m, time) => (m.sync ? beatUnits.format(time) : ms(time))
export function positionText(m, section, at) {
  if (section === 'release') return ms(at * m.r)
  return scansContour(m) ? fmt(100 * at) + '%' : stamp(m, at * m.time)
}
export const loopText = (m) =>
  stamp(m, contour.loopStart(m)) + ' · Loop ' + stamp(m, contour.loopLength(m))

export function setLoop(m, index) {
  if (index === m.line.loop) return
  editor.session.reshape(m, (line) => {
    line.loop = index
  })
  read('Loop start', loopText(m))
}

export function togglePoint(m, { node, section, at, level }) {
  if (node && !node.canRemove) return
  editor.session.reshape(m, (line) => {
    if (node) contour.remove(line, node)
    else contour.insert(line, section, at, level)
  })
}

function loopLength(m, length) {
  const next = contour.retime(m, length)
  if (!next) return say('Loop length out of range')
  const s = editor.session
  s.edit('Loop length', () => {
    s.reshape(m, (line) => {
      line.held.forEach((point, i) => {
        point.at = next.points[i]
      })
    })
    s.update(m, 'time', next.time)
  })
}

function enter(label, initial, apply, beats = false) {
  const value = beats ? beatUnits.format(initial) : fmt(initial, 4)
  const parse = beats ? beatUnits.parse : (text) => Number(text.replace('−', '-'))
  return cmd(label + '…', () => {
    ask(label, value, (text) => {
      const n = parse(text)
      if (Number.isFinite(n)) apply(n)
      else say(beats ? 'Enter beats or a note length' : 'Enter a number')
    })
  })
}

function targetEntry({ param, value, level, low, high }, node, move) {
  const current = value(node.level)
  const label = param.name + (param.unit ? ' (' + param.unit + ')' : '')
  const range = param.format(low) + ' – ' + param.format(high)
  return {
    name: param.name + '…',
    hint: param.format(current),
    help: 'This assignment alone · ' + range,
    action: () =>
      ask(label, fmt(current, 5), (text) => {
        const y = level(param.parse(text))
        if (y == null) return say(range)
        move(node.at, y)
      })
  }
}

export function contourActions(m, hit) {
  const options = []
  const edit = (fn) => editor.session.reshape(m, fn)
  const time = (name, initial, apply, synced) =>
    options.push(enter(name + (synced ? ' (beats)' : ' (ms)'), initial, apply, synced))

  if (contour.loops(m)) time('Loop length', contour.loopLength(m), (n) => loopLength(m, n), m.sync)
  if (!hit) return options

  const { node, section, segment } = hit
  if (node) {
    if (contour.loops(m) && node.canLoop && m.line.loop !== node.index)
      options.push(cmd('Start loop here', () => setLoop(m, node.index)))
    const move = (at, level) => edit((line) => contour.move(line, node, at, level))
    const target = contourTarget(editor.session, m)
    if (target) options.push(targetEntry(target, node, move))
    options.push(enter('Level (%)', node.level * 100, (n) => move(node.at, n / 100)))
    if (node.min !== node.max) {
      if (scansContour(m)) {
        options.push(enter('Position (%)', node.at * 100, (n) => move(n / 100, node.level)))
      } else {
        const held = node.section === 'held'
        const period = held ? m.time : m.r
        time('Position', node.at * period, (n) => move(n / period, node.level), held && m.sync)
      }
    }
    if (node.canRemove) options.push(cmd('Remove point', () => togglePoint(m, hit)))
  } else if (m.line[section].length < limits.frames) {
    options.push(cmd('Add point', () => togglePoint(m, hit)))
  }
  const part = node ?? segment
  if (part.at > 0) {
    const bend = (n) =>
      edit((line) => {
        line[part.section][part.index].bend = clamp(n, -100, 100)
      })
    options.push(enter('Bend (%)', part.bend, bend))
    if (part.bend) options.push(cmd('Straighten', () => bend(0)))
  }
  return options.concat(motionClipboard(m))
}
