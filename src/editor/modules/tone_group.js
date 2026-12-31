import { shapes } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { cmd, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { groupName, groupOf, mask } from '../model/tone_group.js'
import { editor, val } from '../workspace/context.js'
import { live } from '../workspace/live.js'

export function toneGroup(m, name, index) {
  const size = span('group-size')
  const s = editor.session
  const drawing = () => val(m, shapes[m.kind].key)
  const select = menu(
    name,
    () => {
      const i = index(),
        n = i + 1
      const length = groupOf(drawing()).length
      return [
        ['All'],
        ['None'],
        ['Invert'],
        ...(m.kind === 'body' && n !== 2 ? [['Above', 'Upper rings', 1]] : []),
        ['Odd'],
        ['Even'],
        ['One', 'Only ' + n],
        ...(n > 1 && n < length
          ? [
              ['Above', n + ' and above'],
              ['Below', n + ' and below']
            ]
          : []),
        ...(n > 2 && 2 * n <= length ? [['Multiples', 'Multiples of ' + n]] : [])
      ].map(([key, label, at = i]) =>
        cmd(label || key, () => s.reshape(m, (x) => mask(x, key, at)))
      )
    },
    size
  )
  select.append(symbol('down'))
  live(size, (el) => (el.textContent = groupName(drawing())))
  return select
}
