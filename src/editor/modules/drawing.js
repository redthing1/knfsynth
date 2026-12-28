import { number } from '../fabric/controls.js'
import { Parameter } from '../fabric/parameter.js'
import { editor, get } from '../workspace/context.js'
import { live } from '../workspace/live.js'

// follow the selected item without creating a stroke override. a drag
// commits as one edit even when it crosses many intermediate values.
export function drawingNumber(m, spec, read, write) {
  const s = editor.session
  const p = new Parameter({ ...spec, initial: read() })
  let held = false
  p.onValue((_, external) => {
    if (external || s !== editor.session || get(m.id) !== m) return
    if (p.editing && !held) {
      held = true
      s.begin(p.name)
    }
    s.reshape(m, (drawing) => write(drawing, p.value))
  })
  const end = p.end.bind(p)
  p.end = (cancel) => {
    end(cancel)
    if (held && s === editor.session) s.finish(cancel)
    held = false
  }
  return live(number(p), () => {
    if (!p.editing) p.set(read(), true)
  })
}
