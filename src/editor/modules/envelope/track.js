import { drivenContour } from '../../../knf/patch/catalog.js'
import { paths } from '../../model/patch.js'
import { partClock } from '../../model/timing.js'
import { signal, part as viewPart, editor, tempo } from '../../workspace/context.js'
import { motion, cursor, triggerAge } from '../../workspace/live.js'

function destinations(m) {
  const targets = new Set()
  for (const link of paths(editor.session.p, m.id)) {
    const part = viewPart(link.to)
    const timing = part?.amp.id === link.to && ['wait', 'length', 'duration'].includes(link.key)
    targets.add(timing ? null : part)
  }
  return targets
}

// one envelope can start at several different times. the compact contour
// and the time view follow the same sounding parts.
export function track(plot, m, position, resolve, createHead) {
  const amp = m.kind === 'amp'
  const owner = amp ? viewPart(m.id) : null
  const receivers = amp ? null : destinations(m)
  const heads = []
  if (resolve) motion(plot, (info) => resolve(triggerAge(info, owner) >= 0 ? info.controls : null))

  cursor(plot, (info, projected, sampled) => {
    const elapsed = createHead ? sampled : projected
    let count = 0
    const show = (age, gate, beats, shift) => {
      if (age < 0) return
      const index = count++
      heads[index] ??= createHead ? createHead() : plot.handle('Time', 'locator')
      // a fresh attack should appear on its first frame.
      if (createHead) shift = Math.max(shift, -age / 2)
      const held = gate == null ? shift : Math.min(shift, Math.max(0, gate - age))
      const value = position(Math.max(0, age + shift), gate, info, beats + (held * tempo()) / 60000)
      heads[index](value, 0)
    }
    if (info.count && !drivenContour(m)) {
      if (amp) {
        const age = triggerAge(info, owner)
        if (age >= 0) show(age, info.timing[owner.id].gate, info.beats, elapsed)
      } else if (!m.clock || !receivers.size) {
        show(info.age, info.gate, info.beats, elapsed)
      } else {
        for (const part of receivers) {
          if (!part) {
            show(info.age, info.gate, info.beats, elapsed)
            continue
          }
          const age = triggerAge(info, part)
          if (age < 0) continue
          const onset = signal(part.amp, 'wait', info.controls)
          const time = info.timing[part.id]
          const duration = signal(part.amp, 'duration', info.controls)
          const local = partClock(age, time.gate, onset, duration)
          show(local.age, local.gate, time.beats, (elapsed * 100) / duration)
        }
      }
    }
    for (let i = count; i < heads.length; i++) heads[i](-1, 0)
  })
}
