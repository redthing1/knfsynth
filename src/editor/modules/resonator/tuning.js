import { math } from '../../../host/wasm/module.js'
import { cmd } from '../../fabric/elements.js'
import { openCommands } from '../../fabric/menu.js'
import { midi } from '../../fabric/parameter.js'
import { strikeBar, strikeRow } from '../../model/bar_strike.js'
import { drawingChoice } from '../../model/choices.js'
import { melodies } from '../../model/pitch_rows.js'
import { copy } from '../../model/patch.js'
import { barTuning, bodySettings } from '../../model/resonator.js'
import { tuningScales } from '../../model/scales.js'
import { input } from '../../panels/play.js'
import { audibleItem, audition } from '../../workspace/audition.js'
import {
  editor,
  part,
  referenceKey,
  signal,
  soundingPitch,
  tempo,
  val
} from '../../workspace/context.js'
import { say } from '../../workspace/messages.js'
import { compareItems } from '../../workspace/model_comparison.js'

const idle = () => !input.held && !editor.playing && !editor.audio.info?.playing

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
    if (idle()) trial.play()
  }
}

export function measure(m, info, pair = false, strikeMap) {
  const model = bodySettings(val(m, 'modes'), (k) => signal(m, k, info?.controls))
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
  const { run, phrase } = barTuning(model.modes, rows)
  const items = []
  const seen = new Set()
  function add(name, row) {
    if (!row) return
    const key = row.cents.map((v) => v.toFixed(2)).join()
    if (seen.has(key)) return
    seen.add(key)
    const modes = copy(model.modes)
    modes.cents = row.cents
    const { choice } = drawingChoice(s, m, name, { modes })
    const item = audibleItem(name, () => ({
      ...choice,
      hear() {
        const walk = idle() && strikeRow(s, m, modes, tempo())
        if (!walk) return choice.hear()
        if (!walk.pad) walk.key = referenceKey
        return walk
      }
    }))
    item.current = row.cents.every((c, i) => Math.abs(c - model.modes.cents[i]) < 1e-5)
    item.hint = row.keys.map((key) => midi(Math.round(key))).join(' ')
    items.push(item)
  }
  for (const { name, pitches } of melodies(s, m, editor.view)) add(name, phrase(pitches))
  for (const [name, intervals] of tuningScales(s, m)) add(name, run(intervals))
  return compareItems(items)
}
