import { ratioStops } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { cmd } from '../fabric/elements.js'
import { keyIntervals, ratioEntry } from '../model/intervals.js'
import { notes } from '../model/notes.js'
import { editor, part, referenceKey, soundingPitch } from '../workspace/context.js'
import { settingsMenu } from '../workspace/settings_menu.js'

function intervalMenu(anchor, node, title, tuning, hint) {
  const { ratios, selected, settings, set } = tuning
  const entries = ratios.map((r) => ({ name: ratioEntry.format(r), hint: hint(r) }))
  settingsMenu(anchor, node, title, entries, {
    selected,
    focus: selected < 0 ? Math.max(0, ratios.indexOf(1)) : selected,
    settings: (i) => settings(ratios[i]),
    apply: (i) => set(ratios[i])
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
