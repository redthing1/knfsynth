import { feedbackPaths } from '../../knf/patch/catalog.js'
import { row, span } from '../fabric/elements.js'
import { insertButton } from '../workspace/insert_actions.js'
import { shortcut } from '../workspace/flow.js'
import { tap } from '../workspace/listening.js'

export function feedbackPath(m) {
  const name = feedbackPaths[m.kind]
  const label = tap(m, name.toLowerCase())
  label.append(span('', name))
  const path = row('feedback-fx', m.fx.map((node) => shortcut(node)))
  const add = insertButton(m, {
    name: 'Process ' + m.name + ' · ' + name,
    text: m.fx.length ? '+' : '+ FX'
  })
  return row('feedback-path', label, path, add)
}
