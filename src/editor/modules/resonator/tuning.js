import { math } from '../../../host/wasm/module.js'
import { fields } from '../../../knf/patch/catalog.js'
import { cmd } from '../../fabric/elements.js'
import { openCommands } from '../../fabric/menu.js'
import { midi } from '../../fabric/parameter.js'
import { strikeBar } from '../../model/bar_strike.js'
import { drawingChoice } from '../../model/choices.js'
import { copy } from '../../model/patch.js'
import { barTuning } from '../../model/resonator.js'
import { noteSets } from '../../model/scales.js'
import { input } from '../../panels/play.js'
import { audibleItem, audition } from '../../workspace/audition.js'
import { editor, part, referenceKey, signal, soundingPitch, val } from '../../workspace/context.js'
import { say } from '../../workspace/messages.js'

export function barPlayer(m, index) {
  const trial = audition(
    () => {
      const target = strikeBar(editor.session, m, index?.())
      if (!target.pad) target.key = referenceKey
      return target
    },
    (e) => say(e.message)
  )
  return () => {
    if (!input.held && !editor.playing && !editor.audio.info?.playing) trial.play()
  }
}

export function measure(m, info, pair = false, strikeMap) {
  const model = { modes: val(m, 'modes') }
  for (const k of fields.body) model[k] = signal(m, k, info?.controls)
  if (strikeMap != null) model.strikeMap = strikeMap
  const key = soundingPitch(part(m.id), info)
  const rows = math.resonances(model, key)
  const other = pair ? math.resonances(model, key, true) : null
  return { rows, other, decay: model.decay, model }
}

export function tuneRow(m, plot, point) {
  return cmd('Tune row…', () => openCommands(plot, 'Tune row', tunings(m), point))
}

export function tunings(m) {
  const { session: s } = editor
  const { model, rows } = measure(m)
  const { run } = barTuning(model.modes, rows)
  const items = []
  for (const [name, intervals] of noteSets(s.p.seq.events, part(m.id)?.pad)) {
    const row = run(intervals)
    if (!row) continue
    const modes = copy(model.modes)
    modes.cents = row.cents
    const make = () => drawingChoice(s, m, name, { modes }).choice
    const item = audibleItem(name, make)
    item.current = row.cents.every((c, i) => Math.abs(c - model.modes.cents[i]) < 1e-5)
    item.hint = row.keys.map((key) => midi(Math.round(key))).join(' ')
    items.push(item)
  }
  return items
}
