import { short } from '../fabric/elements.js'
import { param } from '../workspace/context.js'

// Measure before Trim. Match is a single ordinary edit, never an automatic ride.
export function levelMatch(m) {
  const button = short('Set Trim to match input level', 'Match', null, 'flat')
  const seconds = 2
  const recent = []
  let trim
  button.disabled = true
  button.onclick = () => param(m, 'trim').set(trim)
  function update(now, sample, depth = 1) {
    if (recent.at(-1)?.time === now) return false
    if (recent.at(-1)?.time > now) recent.length = 0
    while (recent.length && recent[0].time < now - seconds) recent.shift()
    if (sample) recent.push({ ...sample, time: now })
    if (!depth) button.disabled = true
    else if (sample?.dryEnergy > 1e-7) {
      let dry = 0
      let wet = 0
      for (const p of recent) {
        dry += p.dryEnergy
        wet += p.wetEnergy
      }
      if (wet > 1e-7) {
        trim = Math.round((100 * Math.log10(dry / wet)) / depth) / 10
        button.disabled = false
      }
    }
    return true
  }
  return { button, update, seconds, recent }
}
