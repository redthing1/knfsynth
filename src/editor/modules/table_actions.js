import { cmd } from '../fabric/elements.js'
import { monoSamples } from '../model/material.js'
import { openAudio } from '../workspace/audio_file.js'
import { clamp } from '../model/patch.js'
import { nearestFrame } from '../../knf/patch/frames.js'
import { readPeriod, addFrame, insertAt, spaced, normalize, smooth } from '../model/wavetable.js'
import { editor, clipboard, val } from '../workspace/context.js'
import { followSelection } from '../workspace/listening.js'
import { refresh } from '../workspace/live.js'
import { say } from '../workspace/messages.js'

export const frameData = (m) => val(m, 'cycles')
const key = (m) => editor.session.frameKey(m, 'cycle')
const position = (m) => val(m, 'seek') * 0.01

export function current(m) {
  const frames = frameData(m)
  return clamp(
    editor.view.frames[key(m)] ?? nearestFrame(frames, position(m)),
    0,
    frames.length - 1
  )
}

export function select(m, index) {
  editor.view.frames[key(m)] = index
  followSelection(m, 'frame')
  refresh()
}

export function setPosition(m) {
  editor.session.update(m, 'seek', 100 * frameData(m)[current(m)].at)
}

export const insertion = (m) => insertAt(frameData(m), position(m))
export function add(m, at = insertion(m), samples) {
  const s = editor.session
  if (at < 0) return say('Choose a wider interval')
  s.edit('Add frame', () => s.reshape(m, (frames) => select(m, addFrame(frames, at, samples))))
}

export function remove(m) {
  const s = editor.session
  if (frameData(m).length < 2) return
  s.edit('Remove frame', () =>
    s.reshape(m, (frames) => {
      const i = current(m)
      frames.splice(i, 1)
      select(m, Math.min(i, frames.length - 1))
    })
  )
}

export function transform(m, fn) {
  const i = current(m)
  editor.session.reshape(m, (frames) => {
    const point = frames[i]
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
    const samples = readPeriod(monoSamples(data))
    transform(m, () => samples)
  })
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
  if (clipboard.cycle)
    commands.push(cmd('Paste frame', () => transform(m, () => clipboard.cycle.slice())))
  commands.push(cmd('Load single cycle…', () => loadCycle(m), 'folder'))
  const copyAt = insertAt(frames, frames[i].at)
  if (copyAt >= 0) commands.push(cmd('Duplicate frame', () => add(m, copyAt, samples)))
  commands.push(
    cmd('Invert', () => transform(m, (a) => a.map((x) => -x))),
    cmd('Reverse', () => transform(m, (a) => a.map((_, i) => a[(a.length - i) % a.length]))),
    cmd('Smooth', () => transform(m, smooth)),
    cmd('Normalize', () => transform(m, normalize)),
    cmd('Clear frame', () => transform(m, (a) => a.map(() => 0)))
  )
  if (frames.length > 1)
    commands.push(
      cmd('Space frames evenly', () =>
        editor.session.reshape(m, (a) => {
          const result = spaced(a.map((p) => p.samples))
          a.splice(0, a.length, ...result)
        })
      ),
      cmd('Remove frame', () => remove(m))
    )
  return commands
}
