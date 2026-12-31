import { row, short, span } from '../fabric/elements.js'
import { levelWindow } from '../model/levels.js'
import { param } from '../workspace/context.js'
import { listenInput } from '../workspace/listen_input.js'
import { tap } from '../workspace/listening.js'

export function detector(m, ...tools) {
  return row(
    'detector-input',
    span('key-label', 'Listen to'),
    listenInput(m),
    tap(m, 'detector'),
    ...tools
  )
}

// Measure before Trim. Match is a single ordinary edit, never an automatic ride.
export function levelMatch(m) {
  const button = short('Set Trim to match input level', 'Match', null, 'flat')
  const level = levelWindow()
  button.disabled = true
  button.onclick = () => param(m, 'trim').set(level.trim)
  function update(now, sample, depth) {
    if (!level.update(now, sample, depth)) return false
    button.disabled = level.trim == null
    return true
  }
  return { button, update, seconds: level.seconds, recent: level.recent }
}
