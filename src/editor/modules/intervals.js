import { ratioStops } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { cmd } from '../fabric/elements.js'
import { openMenu } from '../fabric/menu.js'
import { listenSettings } from '../model/choices.js'
import { keyIntervals, ratioEntry } from '../model/intervals.js'
import { notes } from '../model/notes.js'
import { audition, endAudition, listening } from '../workspace/audition.js'
import { editor, part, referenceKey, soundingPitch } from '../workspace/context.js'
import { say } from '../workspace/messages.js'
import { inspectCandidates } from '../workspace/model_comparison.js'

function intervalMenu(anchor, node, title, tuning, hint) {
  const s = editor.session
  const { ratios, selected, settings, set } = tuning
  const original = ratios[selected] ?? 'original'
  const hear = (r) => listenSettings(s, node, r === original ? {} : settings(r))
  const inspect = inspectCandidates(ratios, hear, undefined, {
    original: () => original,
    sustain: !s.kit,
    live: true
  })
  const loop = listening()
  const items = ratios.map((r) => {
    const name = ratioEntry.format(r)
    const trial = audition(
      () => hear(r),
      (error) => say(error.message),
      'Hear ' + name
    )
    trial.loop = loop
    trial.live = true
    return { name, hint: hint(r), tool: trial.button, trial, inspect }
  })
  const apply = (i) => {
    endAudition()
    set(ratios[i])
  }
  const focus = selected < 0 ? Math.max(0, ratios.indexOf(1)) : selected
  openMenu(anchor, title, items, selected, apply, {
    columns: 2,
    focus,
    compact: true,
    avoid: anchor.closest('.module')
  })
}

function intervals(p, semitones) {
  const pitch = (r) => (semitones ? 12 * Math.log2(r) : r)
  const ratios = semitones
    ? ratioStops.filter((r) => pitch(r) >= p.min && pitch(r) <= p.max)
    : p.positions()
  const selected = ratios.findIndex((r) => p.clamp(pitch(r)) === p.value)
  return {
    ratios,
    selected,
    settings: (r) => ({ [p.key]: p.clamp(pitch(r)) }),
    set: (r) => p.set(pitch(r))
  }
}

export function intervalAction(p) {
  const { key, node } = p
  const semitones = p.unit === 'st' && p.stops
  if (semitones || (key === 'ratio' && p.stops)) {
    return cmd('Intervals…', (anchor) => {
      const tuning = intervals(p, semitones)
      const hint = (r) => (semitones ? p.format(tuning.settings(r)[key]) : '')
      intervalMenu(anchor, node, 'Frequency ratio', tuning, hint)
    })
  }

  const tuning = keyIntervals(editor.session, node, key)
  if (!tuning) return
  const { name, ratios, selected } = tuning
  const title = 'Tune ' + name.toLowerCase() + ' to key'
  return {
    name: title + '…',
    hint: selected < 0 ? 'Track 100%' : ratioEntry.format(ratios[selected]),
    action(anchor) {
      const owner = part(node.id)
      const info = editor.audio?.info
      let pitch = soundingPitch(owner, info)
      if (!owner.pad && info?.timing?.[owner.id]?.pitch == null)
        pitch += editor.view.note - referenceKey
      const reference = math.hz(pitch)
      intervalMenu(anchor, node, title, tuning, (r) => notes.format(reference * r))
    }
  }
}
