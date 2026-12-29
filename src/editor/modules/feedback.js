import { feedbackPaths } from '../../knf/patch/catalog.js'
import { pressed, row, short, span } from '../fabric/elements.js'
import { pressLatch } from '../fabric/input.js'
import { clamp } from '../model/patch.js'
import { editor } from '../workspace/context.js'
import { insertButton } from '../workspace/insert_actions.js'
import { shortcut } from '../workspace/flow.js'
import { tap } from '../workspace/listening.js'
import { live, motion } from '../workspace/live.js'

// Fall through 60 dB in a third of a second, independent of frame rate.
export function outletMeter(m, count) {
  const levels = new Float32Array(count)
  let last = 0
  return (info) => {
    if (!info) return levels
    const dt = info.seconds - last
    last = info.seconds
    const peaks = info.outlets?.[m.id]
    for (let i = 0; i < count; i++) {
      const peak = peaks?.[i]
      const next = peak > 0.001 ? 100 * clamp(1 + Math.log10(peak) / 3) : 0
      levels[i] = Math.max(next, dt < 0 ? 0 : levels[i] - dt * 300)
    }
    return levels
  }
}

export function freeze(m) {
  const held = () => !!editor.audio?.info?.frozen?.[m.id]
  const set = (down) => editor.audio.freeze(m.id, down)
  const button = short(
    'Freeze ' + m.name,
    'Freeze',
    (e) => {
      if (e.detail === 0) set(!held())
    },
    'key freeze'
  )
  button.addEventListener('pointerdown', (e) => {
    pressLatch(e, () => {
      const s = editor.session
      const active = held()
      if (!active) set(true)
      return (latched) => {
        if (editor.session !== s) return
        // A tap toggles the old state. A longer press restores it.
        const keep = latched ? !active : active
        if (!keep) set(false)
      }
    })
  })
  let previous
  const paint = () => {
    const on = held()
    if (previous !== on) pressed(button, on)
    previous = on
  }
  return motion(live(button, paint), paint)
}

export function feedbackPath(m) {
  const name = feedbackPaths[m.kind]
  const label = tap(m, name.toLowerCase())
  label.append(span('', name))
  const path = row(
    'feedback-fx',
    m.fx.map((node) => shortcut(node))
  )
  const add = insertButton(m, {
    name: 'Process ' + m.name + ' · ' + name,
    text: m.fx.length ? '+' : '+ FX'
  })
  return row('feedback-path', label, path, add, freeze(m))
}
