import { defs, feedbackPaths, referenceBpm } from '../../knf/patch/catalog.js'
import { holdSelect } from '../fabric/choice_hold.js'
import { span, button } from '../fabric/elements.js'
import { freq, ms } from '../fabric/parameter.js'
import { noteName, periodMs, timeChoices, timingPath } from '../model/timing.js'
import { editor, val, tempo } from '../workspace/context.js'
import { choice, field, pair } from '../workspace/controls.js'
import { live } from '../workspace/live.js'
import { inspectSettings } from '../workspace/model_comparison.js'
import { settingsMenu } from '../workspace/settings_menu.js'

export function beatFields(m) {
  const division = choice(m, 'division', {
    arrows: false,
    icon: 'down',
    inspect: inspectSettings(m, 'division')
  })
  return { division, swing: pair(m, 'swing') }
}

export function beatMenu(m, caption, keys = timingPath(m)) {
  const s = editor.session
  const rate = keys.time === 'rate'
  const name = m.name + ' · ' + editor.session.param(m, keys.sync).name
  const menu = button(name, { style: 'select' })
  menu.setAttribute('aria-haspopup', 'listbox')
  menu.setAttribute('aria-expanded', 'false')
  function open() {
    const bpm = tempo()
    const timing = timeChoices(s, m, bpm, keys)
    const entries = timing.choices.map(({ name, sync, time }) => {
      const duration = sync ? (time * referenceBpm) / bpm : time
      if (rate) return { name, hint: freq(1000 / duration) }
      const { min, max } = defs[m.kind][keys.time]
      if (feedbackPaths[m.kind]) {
        if (duration > max) return { name, hint: ms(max) + ' max' }
        if (duration < min) return { name, hint: ms(min) + ' min' }
      }
      return { name, hint: ms(duration) }
    })
    return settingsMenu(menu, m, name, entries, timing)
  }
  menu.addEventListener('click', open)
  holdSelect(menu, open)
  const view = span('kf-select beat-menu', menu)
  const control = field(m, keys.sync, view, s.applies(m))
  return live(control, () => {
    const sync = !!val(m, keys.sync)
    const label = caption
      ? sync
        ? 'Beats'
        : caption
      : sync
        ? noteName(periodMs(keys, val(m, keys.time))) || 'Beat'
        : rate
          ? 'Hz'
          : 'ms'
    menu.classList.toggle('synced', sync)
    if (menu.textContent !== label) {
      menu.textContent = label
      menu.setAttribute('aria-label', name + ', ' + label)
    }
  })
}
