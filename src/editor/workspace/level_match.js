import { listenSetting } from '../model/choices.js'
import { WetLevels, hasWetTrim } from '../model/levels.js'
import { audition } from './audition.js'
import { editor } from './context.js'
import { say } from './messages.js'

export const levels = new WetLevels()

export function matchLevel(m) {
  if (!hasWetTrim(m)) return
  const s = editor.session
  const target = levels.trim(s, m)
  if (target == null || !s.val(m, 'on') || !s.val(m, 'mix')) return
  const trim = s.param(m, 'trim')
  const value = trim.clamp(target)
  const limit = value !== target ? ' · limit' : ''
  const trial = audition(
    () => listenSetting(s, m, 'trim', value),
    (error) => say(error.message),
    'Hear matched level'
  )
  return {
    name: 'Match wet level',
    hint: 'Trim ' + trim.format(value) + limit,
    tool: trial.button,
    action: () => trim.set(value)
  }
}
