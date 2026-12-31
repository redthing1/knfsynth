import { openMenu } from '../fabric/menu.js'
import { listenSettings } from '../model/choices.js'
import { audition, endAudition, listening } from './audition.js'
import { editor } from './context.js'
import { say } from './messages.js'
import { inspectCandidates } from './model_comparison.js'

// ratios and beat divisions can change several settings together. keep
// the same note playing as the ear moves through the list.
export function settingsMenu(anchor, node, title, entries, { selected, settings, apply, focus }) {
  const s = editor.session
  const hear = (i) => listenSettings(s, node, i === selected ? {} : settings(i))
  const inspect = inspectCandidates(
    entries.map((_, i) => i),
    hear,
    undefined,
    {
      original: () => selected,
      sustain: !s.kit,
      live: true
    }
  )
  const loop = listening()
  const items = entries.map(({ name, hint }, i) => {
    const trial = audition(
      () => hear(i),
      (error) => say(error.message),
      'Hear ' + name
    )
    trial.loop = loop
    trial.live = true
    return { name, hint, tool: trial.button, trial, inspect }
  })
  const choose = (i) => {
    endAudition()
    apply(i)
  }
  return openMenu(anchor, title, items, selected, choose, {
    columns: items.length > 10 ? 2 : 1,
    focus,
    compact: true,
    avoid: anchor.closest('.module')
  })
}
