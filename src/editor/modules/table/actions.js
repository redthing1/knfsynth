import { limits } from '../../../knf/patch/catalog.js'
import { frameCount } from '../../../knf/patch/cycles.js'
import { cmd } from '../../fabric/elements.js'
import { openCommands } from '../../fabric/menu.js'
import { drawingCommand } from '../../library/browser.js'
import { monoSamples } from '../../model/material.js'
import { fromTable } from '../../workspace/capture.js'
import { openAudio } from '../../workspace/audio_file.js'
import { nearestFrame } from '../../../knf/patch/frames.js'
import {
  cycle,
  shapes,
  frameAt,
  readPeriod,
  fitCycle,
  addFrame,
  insertAt,
  spaced,
  normalize,
  smooth,
  blend,
  offsetOf,
  duplicateRow
} from '../../model/wavetable.js'
import {
  editor,
  clipboard,
  val,
  cycleSelection,
  frameView,
  betweenFrames
} from '../../workspace/context.js'
import { followSelection } from '../../workspace/listening.js'
import { read } from '../../workspace/readout.js'
import { refresh } from '../../workspace/live.js'
import { say } from '../../workspace/messages.js'

export const grid = (m) => val(m, 'cycles')
export const current = (m) => cycleSelection(m).i
export const currentRow = (m) => cycleSelection(m).row
export const frameData = (m, drawing = grid(m)) => drawing.rows[currentRow(m)].frames
const position = (m) => val(m, 'seek') * 0.01

function remember(m, row, i) {
  editor.view.frames[editor.session.frameKey(m, 'cycle')] = offsetOf(grid(m).rows, row) + i
  followSelection(m, 'frame')
}

export function select(m, i, row = currentRow(m)) {
  if (i !== current(m) || row !== currentRow(m)) {
    const { frames } = grid(m).rows[row]
    read('Frame ' + (i + 1) + ' / ' + frames.length, +(frames[i].at * 100).toFixed(2) + '%')
  }
  const changed = row !== currentRow(m)
  remember(m, row, i)
  if (changed) editor.redraw.editors()
  else refresh()
}

export function chooseRow(m, row) {
  select(m, nearestFrame(grid(m).rows[row].frames, position(m)), row)
}

export function setPosition(m) {
  const { row, i } = cycleSelection(m)
  const target = grid(m).rows[row]
  const s = editor.session
  s.begin('Set wavetable position')
  s.update(m, 'seek', 100 * (betweenFrames(m)?.at ?? target.frames[i].at))
  if (grid(m).rows.length > 1) s.update(m, 'row', 100 * target.at)
  s.finish()
}

export function replaceRows(m, rows, index = 0, name = 'Load wavetable') {
  const s = editor.session
  const { row, i } = frameAt({ rows }, index)
  s.edit(
    name,
    () => {
      s.reshape(m, (table) => {
        table.rows = rows
        const last = rows[0].frames[0].samples.length / 2 - 1
        if (table.group?.[0] > last) delete table.group
        else if (table.group?.[1] > last) table.group = [table.group[0], last]
      })
      s.update(m, 'seek', rows[row].frames[i].at * 100)
      s.update(m, 'row', rows[row].at * 100)
    },
    { select: () => remember(m, row, i) }
  )
}

export function addRow(m) {
  const { row, i } = cycleSelection(m)
  const s = editor.session
  s.edit('Duplicate row', () =>
    s.reshape(m, (table) => {
      const next = duplicateRow(table, row)
      remember(m, next, i)
      s.update(m, 'row', table.rows[next].at * 100)
    })
  )
}

export function removeRow(m) {
  const row = currentRow(m)
  if (grid(m).rows.length === 1) return
  const s = editor.session
  s.edit('Remove row', () =>
    s.reshape(m, ({ rows }) => {
      rows.splice(row, 1)
      const next = Math.min(row, rows.length - 1)
      remember(m, next, nearestFrame(rows[next].frames, position(m)))
      s.update(m, 'row', rows[next].at * 100)
    })
  )
}

const room = (m) => frameCount(grid(m)) < limits.tableFrames

export function insertion(m) {
  if (!room(m)) return -1
  const pair = betweenFrames(m)
  if (pair) return pair.fits ? pair.at : -1
  return insertAt(frameData(m), position(m))
}
export function add(m, at = insertion(m), samples) {
  const s = editor.session
  if (at < 0 || !room(m)) return say('Choose a wider interval')
  const row = currentRow(m)
  let index
  s.edit(
    'Add frame',
    () =>
      s.reshape(m, (table) => {
        const frames = table.rows[row].frames
        index = addFrame(frames, at, samples || blend(frames, at, table.blend))
      }),
    {
      select() {
        const view = frameView(m)
        if (view.mode === 'Between') view.mode = 'Wave'
        remember(m, row, index)
      }
    }
  )
}

export function remove(m) {
  const s = editor.session
  if (frameData(m).length < 2) return
  const { row, i } = cycleSelection(m)
  s.edit('Remove frame', () =>
    s.reshape(m, (table) => {
      const frames = table.rows[row].frames
      frames.splice(i, 1)
      remember(m, row, Math.min(i, frames.length - 1))
    })
  )
}

export function transform(m, fn) {
  const i = current(m)
  editor.session.reshape(m, (table) => {
    const point = frameData(m, table)[i]
    point.samples = fn(point.samples)
  })
}

export function loadCycle(m, file) {
  const index = current(m)
  const frame = frameData(m)[index]
  const original = frame.samples.slice()
  return openAudio(m, file, ({ data }) => {
    if (
      current(m) !== index ||
      frameData(m)[index] !== frame ||
      frame.samples.some((v, i) => v !== original[i])
    )
      throw Error('Frame changed · choose the file again')
    const samples = readPeriod(monoSamples(data), 0, 100, original.length)
    transform(m, () => samples)
  })
}

export function replacements(m) {
  return Object.keys(shapes).map((name) =>
    cmd(
      'Replace with ' + name,
      () => transform(m, (a) => cycle(name, a.length)),
      name.toLowerCase()
    )
  )
}

export function frameActions(m) {
  const i = current(m)
  const frames = frameData(m)
  const samples = frames[i].samples
  const commands = [
    cmd('Set Position here', () => setPosition(m)),
    cmd('Copy frame', () => {
      clipboard.cycle = samples.slice()
    })
  ]
  if (clipboard.cycle) {
    const fit = clipboard.cycle.length === samples.length ? '' : ' · fit to ' + samples.length
    const pasted = () => fitCycle(clipboard.cycle, samples.length)
    commands.push(cmd('Paste frame' + fit, () => transform(m, pasted)))
    const at = insertion(m)
    if (at >= 0) commands.push(cmd('Paste as new frame' + fit, () => add(m, at, pasted())))
  }
  commands.push(drawingCommand(m), fromTable(m, true))
  if (frames.length > 1) commands.push(fromTable(m))
  commands.push({ ...cmd('Load single cycle…', () => loadCycle(m), 'folder'), separate: true })
  const copyAt = insertAt(frames, frames[i].at)
  if (copyAt >= 0 && room(m)) commands.push(cmd('Duplicate frame', () => add(m, copyAt, samples)))
  commands.push(
    cmd('Replace with…', (anchor) => openCommands(anchor, 'Replace frame', replacements(m))),
    cmd('Invert', () => transform(m, (a) => a.map((x) => -x))),
    cmd('Reverse', () => transform(m, (a) => a.map((_, i) => a[(a.length - i) % a.length]))),
    cmd('Smooth whole frame', () => transform(m, smooth)),
    cmd('Normalize', () => transform(m, normalize)),
    cmd('Clear frame', () => transform(m, (a) => a.map(() => 0)))
  )
  if (frames.length > 1)
    commands.push(
      cmd('Space frames evenly', () =>
        editor.session.reshape(m, (table) => {
          const a = frameData(m, table)
          const result = spaced(a.map((p) => p.samples))
          a.splice(0, a.length, ...result)
        })
      ),
      cmd('Remove frame', () => remove(m))
    )
  return commands
}
