import { limits } from '../../knf/patch/catalog.js'
import { listenFixed, pin } from './choices.js'
import { directStrike } from './contact_edit.js'
import { positions } from './contact_surface.js'
import { lookup } from './patch.js'

export const barCentre = (i) => (100 * (i + 0.5)) / limits.modes

// Use the instrument's own excitation. A rake at rest needs one crossing,
// so tap the nearest audible ridge in the preview only.
export function strikeBar(s, body, index) {
  // Strike uses the whole mallet. A key on the tuning ruler picks one bar.
  const settings =
    index == null
      ? { position: s.val(body, 'position') }
      : { position: barCentre(index), mallet: 0 }
  const result = listenFixed(s, body, settings)
  const part = s.owners.get(body.id)
  for (const m of part?.sources ?? []) {
    if (m.kind !== 'contact' || !s.val(m, 'clock')) continue
    const rows = s.val(m, 'contacts')
    const points = positions(rows)
    let nearest,
      distance = Infinity
    for (const [i, x] of points.entries()) {
      const d = Math.abs(x - settings.position)
      if (rows[i].level && d < distance) {
        nearest = i
        distance = d
      }
    }
    if (nearest == null) continue
    const { hand } = directStrike(rows, [nearest], true)
    const target = lookup(result.patch, m.id)
    for (const [k, v] of Object.entries(hand)) pin(result.patch, target, k, v)
  }
  return result
}
