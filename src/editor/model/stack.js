import { math } from '../../host/wasm/module.js'
import { stackTunes } from '../../knf/patch/catalog.js'

// use the player's full stereo layout even when width is closed.
// the order and the interval of a surviving voice stay put as pairs join.
const layouts = new Map()
export function stackOrder(count) {
  if (!layouts.has(count)) {
    const voices = math.unison({ kind: 'osc', unison: count, stereo: 100 })
    voices.sort((a, b) => a.pan - b.pan)
    layouts.set(
      count,
      voices.map((v) => (v.slot ? stackTunes[v.slot - 1] : null))
    )
  }
  return layouts.get(count)
}

export function inStack(count, slot) {
  if (count < 2 || !Number.isInteger(slot)) return false
  return stackOrder(count).includes(slot === 0 ? null : stackTunes[slot - 1])
}

export function tunedVoice(s, m) {
  return stackOrder(s.val(m, 'unison')).find(
    (k) => k && (s.val(m, k) || s.targets.has(m.id + '.' + k))
  )
}

export function clearTuning(s, m) {
  s.begin('Reset intervals · ' + m.name, m)
  for (const key of stackTunes) if (s.val(m, key)) s.update(m, key, 0)
  s.finish()
}
