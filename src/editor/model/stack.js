import { math } from '../../host/wasm/module.js'
import { defs, stackVoices } from '../../knf/patch/catalog.js'

export const stackRows = { tune: 'Tune', level: 'Level', lean: 'Lean' }

export function stackTabs(m) {
  return m.kind === 'osc' ? ['Spread', 'Voices', 'Waves', 'Starts'] : ['Spread', 'Voices', 'Starts']
}

export function stackView(m, saved) {
  const voice = Number.isInteger(saved?.i) && stackVoices[saved.i]
  if (!voice) return
  const mode = saved.mode === 'tune' ? 'voices' : saved.mode
  if (!stackTabs(m).some((tab) => tab.toLowerCase() === mode)) return

  const view = { mode, i: voice.slot }
  if (saved.row === 'mix' || Object.hasOwn(stackRows, saved.row)) view.row = saved.row
  if (Object.hasOwn(voice.starts, saved.clock) && defs[m.kind][voice.starts[saved.clock]])
    view.clock = saved.clock
  return view
}

const fields = new Map()
for (const voice of stackVoices) {
  for (const [clock, key] of Object.entries(voice.starts))
    fields.set(key, { voice, row: 'start', clock })
  for (const row of Object.keys(stackRows)) {
    if (voice[row]) fields.set(voice[row], { voice, row })
  }
}
export const stackField = (key) => fields.get(key)

// Keep the original left-to-right order even when voices cross or
// stereo is closed. Changing a mix must not move the control being held.
const layouts = new Map([[1, []]])
export function stackOrder(count) {
  if (!layouts.has(count)) {
    const voices = math.unison({ kind: 'osc', unison: count, stereo: 100 })
    voices.sort((a, b) => a.pan - b.pan)
    layouts.set(
      count,
      voices.map((v) => stackVoices[v.slot])
    )
  }
  return layouts.get(count)
}

export function inStack(count, slot) {
  return stackOrder(count).includes(stackVoices[slot])
}

export function editedMember(s, m) {
  const order = stackOrder(s.val(m, 'unison'))
  for (const row of Object.keys(stackRows)) {
    for (const voice of order) {
      const key = voice[row]
      if (key && (s.val(m, key) !== defs[m.kind][key].initial || s.targets.has(m.id + '.' + key)))
        return key
    }
  }
}

function reset(s, m, title, keys) {
  s.begin('Reset ' + title + ' · ' + m.name, m)
  for (const key of keys) {
    if (!key) continue
    const initial = defs[m.kind][key].initial
    if (s.val(m, key) !== initial) s.update(m, key, initial)
  }
  s.finish()
}

export function resetStackRow(s, m, row) {
  reset(
    s,
    m,
    stackRows[row],
    stackVoices.map((voice) => voice[row])
  )
}

export function resetVoiceMix(s, m, voice) {
  reset(s, m, voice.name + ' mix', [voice.lean, voice.level])
}
