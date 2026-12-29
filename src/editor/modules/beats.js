import { defs, feedbackPaths, referenceBpm } from '../../knf/patch/catalog.js'
import { span, button } from '../fabric/elements.js'
import { openMenu } from '../fabric/menu.js'
import { ms } from '../fabric/parameter.js'
import { noteName, timeChoices } from '../model/timing.js'
import { editor, val, tempo } from '../workspace/context.js'
import { mainPath } from '../model/scans.js'
import { field } from '../workspace/controls.js'
import { live } from '../workspace/live.js'

export function beatMenu(m, caption, keys = mainPath) {
  const s = editor.session
  const name = m.name + ' · ' + editor.session.param(m, keys.sync).name
  const menu = button(name, { style: 'select' })
  menu.setAttribute('aria-haspopup', 'listbox')
  menu.setAttribute('aria-expanded', 'false')
  menu.addEventListener('click', () => {
    const bpm = tempo()
    const { choices, selected, apply } = timeChoices(s, m, bpm, keys)
    const entries = choices.map(({ name, sync, time }) => {
      const duration = sync ? (time * referenceBpm) / bpm : time
      const { min, max } = defs[m.kind][keys.time]
      if (feedbackPaths[m.kind]) {
        if (duration > max) return { name, hint: ms(max) + ' max' }
        if (duration < min) return { name, hint: ms(min) + ' min' }
      }
      return { name, hint: ms(duration) }
    })
    openMenu(menu, name, entries, selected, apply, { columns: entries.length > 10 ? 2 : 1 })
  })
  const view = span('kf-select beat-menu', menu)
  const control = field(m, keys.sync, view, s.applies(m))
  return live(control, () => {
    const sync = !!val(m, keys.sync)
    const label = caption
      ? sync
        ? 'Beats'
        : caption
      : sync
        ? noteName(val(m, keys.time)) || 'Beat'
        : 'ms'
    menu.classList.toggle('synced', sync)
    if (menu.textContent !== label) {
      menu.textContent = label
      menu.setAttribute('aria-label', name + ', ' + label)
    }
  })
}
