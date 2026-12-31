import { number } from '../fabric/controls.js'
import { cmd, div, row, span } from '../fabric/elements.js'
import { Parameter, ms } from '../fabric/parameter.js'
import { canvas } from '../fabric/plot.js'
import { dustPeriods, dustRate, dustTaps, keepDust } from '../model/dust.js'
import { audibleItem } from '../workspace/audition.js'
import { editor, tempo, waveSettings } from '../workspace/context.js'
import { drag } from '../workspace/controls.js'
import { compareItems } from '../workspace/model_comparison.js'
import { exchangeNotice } from '../workspace/module_items.js'
import { entries, showPicker } from '../workspace/module_picker.js'
import { openDrawing } from '../workspace/navigation.js'

export function dustAction(m, start = 0, model) {
  const live = model ? { ...model } : waveSettings(m, editor.audio.info)
  const bpm = tempo()
  return cmd('As Contact…', (anchor) => taps(anchor, m, live, bpm, start))
}

function taps(anchor, m, live, bpm, start) {
  const s = editor.session
  const first = new Parameter({
    name: 'First',
    min: 1,
    max: Math.max(128, start + 64),
    step: 1,
    initial: start + 1
  })
  const g = canvas('Drag to the last tap', 'dust tap-range')
  const kept = g.trace()
  const rest = g.trace('dust-stems')
  const time = span('axis-reading')
  const length = row('')
  const fields = row(
    'preview-depth',
    'First',
    number(first, { arrows: true }),
    'Taps',
    length,
    time
  )
  const list = div('')
  let count, marks, choice
  const name = m.variants?.contact ? 'Replace taps' : 'Edit in Contact'
  const item = audibleItem(name, () => choice, openDrawing)

  function select(n) {
    choice = keepDust(s, m, { live, bpm, first: first.value - 1, count: n })
    const line = (mark) => 'M' + mark.x + ' ' + mark.y + 'V91'
    kept(marks.slice(0, n).map(line).join(''))
    rest(marks.slice(n).map(line).join(''))
    time.textContent = ms(choice.span)
    item.trial.refresh({ sustain: true })
  }

  function begin() {
    const contacts = dustTaps(live, bpm, first.value - 1)
    const extent = contacts.at(-1).at || 1
    marks = contacts.map((p) => ({ x: 8 + (344 * p.at) / extent, y: 91 - 0.78 * p.level }))
    if (contacts.length === 1) {
      length.replaceChildren('1')
      count = undefined
      select(1)
      return
    }
    const target = count?.value ?? Math.ceil(dustPeriods(dustRate(live, bpm)))
    count = new Parameter({ name: 'Taps', min: 1, max: contacts.length, step: 1, initial: target })
    count.onValue((p) => select(p.value))
    length.replaceChildren(number(count, { arrows: true }))
    select(count.value)
  }
  first.onValue(begin)
  begin()
  drag(
    g,
    '',
    () => count || false,
    (q, p) => {
      const end = marks.findIndex(
        ({ x }, i) => i + 1 === marks.length || q.x * 720 < x + marks[i + 1].x
      )
      p.set(end + 1)
    }
  )
  item.hint = exchangeNotice(m, choice) || (s.local ? 'Both strokes' : '')
  entries(list, name, compareItems([item]))
  showPicker(anchor, 'As Contact', div('dust-taps', g, fields), list)
}
