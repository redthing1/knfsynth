import { feedbackPaths } from '../../knf/patch/catalog.js'
import { pressed, row, short, span } from '../fabric/elements.js'
import { pressLatch } from '../fabric/input.js'
import { editor } from '../workspace/context.js'
import { insertButton } from '../workspace/insert_actions.js'
import { shortcut } from '../workspace/path/links.js'
import { tap } from '../workspace/listening.js'
import { live, motion } from '../workspace/live.js'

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
