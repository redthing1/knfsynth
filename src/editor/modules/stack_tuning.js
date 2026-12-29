import { stackTunes } from '../../knf/patch/catalog.js'
import { div, span, short } from '../fabric/elements.js'
import { fmt } from '../fabric/parameter.js'
import { stackOrder } from '../model/stack.js'
import { param, val } from '../workspace/context.js'
import { fader, pair } from '../workspace/controls.js'
import { live, refresh } from '../workspace/live.js'

function member(m, key, select) {
  const pitch = live(span('voice-pitch'), (label) => {
    const value = val(m, key)
    const text = (value > 0 ? '+' : '') + fmt(value, 2)
    if (label.textContent === text) return
    label.textContent = text
    label.dataset.rounded = String(Math.round(value))
  })
  const control = fader(m, key, { caption: pitch, relative: true })
  for (const type of ['focusin', 'pointerdown']) control.addEventListener(type, () => select(key))
  return control
}

export function stackTuning(m, remember) {
  const root = div('stack-root', span('', 'Root'))
  root.title = 'Follows the oscillator pitch'
  const count = param(m, 'unison')
  const add = short('Add a pair to ' + m.name, '+ Pair', () => count.set(3))
  const lines = div('stack-lines')
  const scale = div('display stack-tuning', lines, add)
  const field = div('stack-interval')
  const controls = [field, pair(m, 'pitch', 'All', true), pair(m, 'ratio'), pair(m, 'cents')]
  const cells = new Map()
  let order, selected

  // following an assignment can point outside the current stack.
  // keep the original value editable without silently adding voices.
  function restore(key) {
    let n = count.value
    while (n < count.max && !stackOrder(n).includes(key)) ++n
    const name = param(m, key).name
    return short('Enable ' + name + ' · ' + n + ' voices', '+ ×' + n, () => count.set(n))
  }

  function select(key) {
    if (key === selected) return
    cells.get(selected)?.classList.remove('chosen')
    selected = key
    remember(key)
    cells.get(key)?.classList.add('chosen')
    field.hidden = !key
    if (key) field.replaceChildren(pair(m, key, order.includes(key) ? null : restore(key)))
    else field.replaceChildren()
    refresh()
  }

  function show(key) {
    const next = stackOrder(count.value)
    if (order !== next) {
      order = next
      const columns = order.map((k) => {
        if (!k) return root
        if (!cells.has(k)) cells.set(k, member(m, k, select))
        return cells.get(k)
      })
      lines.replaceChildren(...columns)
      lines.hidden = count.value === 1
      add.hidden = !lines.hidden
      if (!key && selected && order.includes(selected)) key = selected
      if (!key && !lines.hidden) key = stackTunes[0]
      cells.get(selected)?.classList.remove('chosen')
      selected = undefined
      select(key || null)
    } else if (key) select(key)
    field.hidden = !selected
    return selected
  }
  live(scale, () => {
    if (!scale.hidden) show()
  })
  return { scale, controls, show }
}
