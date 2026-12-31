import { defs, isOscillator, stackVoices } from '../../knf/patch/catalog.js'
import { stackOrder } from './stack.js'

export function rememberStarts(s, info) {
  if (info.preview || !info.starts || !info.count) return
  for (const id in info.starts) {
    const m = s.byId.get(id)
    if (!isOscillator(m) || (s.monitor === id && s.band === 'member')) continue
    const timing = info.timing[s.owners.get(id)?.id]
    if (!timing) continue
    const scope = info.scope || ''
    // Playing the kept attack should leave the original available on undo.
    if (!s.val(m, 'restart', scope)) continue
    const positions = info.starts[id]
    if (positions.length !== s.val(m, 'unison', scope)) continue
    const previous = s.state.starts.get(id) || { kind: m.kind }
    const time = info.seconds - timing.age * 0.001
    // A chord may release its newest note while an older note keeps ringing.
    const prior = previous[scope]
    if (prior && time <= prior.time + 0.0001 && info.seconds >= prior.time) continue
    previous[scope] = { positions, time }
    previous[''] = previous[scope]
    s.state.starts.set(id, previous)
  }
}

export function lastStarts(s, m) {
  const saved = s.state.starts.get(m.id)?.[s.scopeFor(m)]
  if (saved?.positions.length === s.val(m, 'unison')) return saved.positions
}

const solo = [stackVoices[0]]
export function startVoices(count) {
  return count === 1 ? solo : stackOrder(count)
}

// The clock report follows slot order and omits the centre of an even stack.
export function startValue(played, voice, clock) {
  const first = played.length % 2 ? 0 : 1
  return 100 * played[voice.slot - first][clock]
}

// Store the actual clocks before PM, phase and scatter. These can
// change again on the very next key without applying them twice.
export function keepStarts(s, m, played = lastStarts(s, m)) {
  if (!played || played.length !== s.val(m, 'unison')) return
  s.begin('Keep starts · ' + m.name, m)
  for (const voice of startVoices(played.length)) {
    for (const [clock, key] of Object.entries(voice.starts)) {
      if (defs[m.kind][key]) s.update(m, key, startValue(played, voice, clock))
    }
  }
  s.update(m, 'restart', 0)
  s.finish()
}

export function hasCustomStarts(s, m) {
  if (s.val(m, 'restart')) return false
  return startVoices(s.val(m, 'unison')).some(({ starts }) =>
    Object.values(starts).some((key) => {
      const field = defs[m.kind][key]
      return field && s.val(m, key) !== field.initial
    })
  )
}

export function arrangeStarts(s, m, clock, selected, mode) {
  const voices = startVoices(s.val(m, 'unison'))
  const first = voices.indexOf(selected)
  const origin = s.val(m, selected.starts[clock])
  s.begin(mode + ' starts · ' + m.name, m)
  for (const [i, voice] of voices.entries()) {
    const key = voice.starts[clock]
    let value = origin
    if (mode === 'Space') value = (origin + 100 + ((i - first) * 100) / voices.length) % 100
    else if (mode === 'Reset') value = defs[m.kind][key].initial
    s.update(m, key, value)
  }
  s.finish()
}
