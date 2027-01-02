import { short, span } from '../fabric/elements.js'
import { valueMenu } from '../fabric/input.js'
import { onContext } from '../fabric/menu.js'
import { listenSettings } from '../model/choices.js'
import { WetLevels, hasWetTrim } from '../model/levels.js'
import { audition } from './audition.js'
import { editor } from './context.js'
import { live, motion } from './live.js'
import { say } from './messages.js'
import { inspectCandidates } from './model_comparison.js'
import { read } from './readout.js'

export const levels = new WetLevels()

const name = 'Match wet level'

export function levelReference(m) {
  const s = editor.session
  if (s.val(m, 'on') && s.val(m, 'mix')) return levels.trim(s, m)
}

function proposal(m, target) {
  const s = editor.session
  const trim = s.param(m, 'trim')
  const value = trim.clamp(target)
  const limit = value !== target ? ' · limit' : ''
  return {
    hint: 'Trim ' + trim.format(value) + limit,
    hear: () => listenSettings(s, m, { trim: value }),
    apply: () => trim.set(value)
  }
}

function monitor(m, match, kind) {
  const trial = match.hear()
  trial.monitor = m.id
  trial.band = kind === 'input' ? 'input' : ''
  return trial
}

export function listenMatched(m, kind) {
  const target = levelReference(m)
  if (target != null) return monitor(m, proposal(m, target), kind)
}

export function matchLevel(m) {
  if (!hasWetTrim(m)) return
  const target = levelReference(m)
  if (target == null) return
  const match = proposal(m, target)
  const trial = audition(match.hear, (error) => say(error.message), 'Hear matched level')
  return { name, hint: match.hint, tool: trial.button, action: match.apply }
}

// the top bar is the input. the lower one compares the same passage
// through the circuit and its current trim, before the dry mix.
export function matchButton(m) {
  const difference = span('level-pair')
  const amount = span('')
  const button = short(name, difference, () => match?.apply(), 'icon level-match')
  const control = span('level-control', button)
  let previous, match, last

  function describeLevel() {
    amount.textContent = button.dataset.heard === 'input' ? 'Input' : (match?.hint ?? 'Play a note')
    button.setAttribute('aria-description', amount.textContent)
  }

  function update() {
    const target = levelReference(m)
    if (target !== previous || last === undefined) {
      previous = target
      match = target == null ? null : proposal(m, target)
      button.disabled = !match
      describeLevel()
      control.title = match ? 'Input above · Wet below' : 'Play to match the wet level'
      button.title = name + ' · ' + control.title + ' · Hold or M to compare · Shift for input'
    }
    const delta = match ? editor.session.val(m, 'trim') - target : 0
    if (last === delta) return
    last = delta
    const ratio = 0.2 + 0.8 / (1 + Math.abs(delta) / 6)
    difference.style.setProperty('--in', delta > 0 ? ratio : 1)
    difference.style.setProperty('--wet', delta < 0 ? ratio : 1)
  }
  const describe = () => read(m.name + ' · ' + name, amount)
  control.addEventListener('pointerenter', describe)
  button.addEventListener('focus', describe)
  onContext(control, (_, point) => {
    const item = matchLevel(m)
    return valueMenu(control, item ? [item] : [], point, editor.session.param(m, 'trim'))
  })
  // listen directly across the insert. both taps keep the circuit running.
  function hear(kind) {
    return monitor(m, match, kind)
  }
  function preview(kind, patch, frame) {
    if (frame) return
    if (patch) button.dataset.heard = kind
    else delete button.dataset.heard
    describeLevel()
  }
  const inspect = inspectCandidates(['match'], hear, preview, {
    original: () => 'input',
    sustain: !editor.session.kit,
    live: true
  })
  inspect(button, 0)
  return motion(live(control, update), update)
}
