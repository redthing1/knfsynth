import { div, gap, icon, row, span } from '../fabric/elements.js'
import { svg } from '../fabric/plot.js'
import { drawingChoice } from '../model/choices.js'
import { tapRhythms, rhythmLevels } from '../model/tap_rhythm.js'
import { editor, param } from './context.js'
import { endAudition } from './audition.js'
import { moduleItem } from './module_items.js'
import { entries, showPicker } from './module_picker.js'
import { openField } from './navigation.js'

function thumbnail(points, melody) {
  const image = svg('svg', { width: 84, height: 18, 'aria-hidden': true })
  if (melody) {
    const low = Math.min(...points.map((p) => p.tune))
    const high = Math.max(...points.map((p) => p.tune))
    const notes = points.map(({ at, tune }) => {
      const y = 16 - (14 * (tune - low)) / (high - low)
      return 'M' + at * 0.78 + ' ' + y + 'h6'
    })
    image.append(svg('path', { d: notes.join(''), stroke: 'currentColor', 'stroke-width': 3 }))
    return image
  }
  const peak = Math.max(...points.map((p) => p.level))
  const marks = points.map(
    ({ at, level }) => 'M' + (2 + at * 0.8) + ' 17V' + (16 - (15 * level) / peak)
  )
  image.append(
    svg('path', { d: 'M2 17H82', stroke: 'currentColor', opacity: 0.4 }),
    svg('path', { d: marks.join(''), stroke: 'currentColor', 'stroke-width': 2.5 })
  )
  return image
}

export const rhythmTitle = 'Taps from pattern'

export function chooseRhythm(anchor, delay) {
  const s = editor.session
  const bars = tapRhythms(s.p)
  if (!bars.length) return
  const step = s.p.seq.events.find((e) => e.id === editor.view.event)?.step
  const list = div('')
  const title = span('')
  const back = icon('Previous bar', 'prev', () => draw(index - 1))
  const forward = icon('Next bar', 'next', () => draw(index + 1))
  const header = row(
    'add-as',
    bars.length > 1 && back,
    title,
    bars.length > 1 && forward,
    gap(),
    span('', '→ ' + param(delay, 'time').format())
  )
  let index
  function draw(i) {
    endAudition()
    index = i
    back.disabled = i === 0
    forward.disabled = i === bars.length - 1
    const bar = bars[i]
    title.textContent = 'Bar ' + bar.number + ' · ' + bar.meter
    const items = bar.phrases.flatMap((phrase) => {
      const { first, end, points } = phrase
      const range = first === bar.start && end === bar.end ? '' : ' · ' + (first + 1) + '–' + end
      function itemFor(melody) {
        const name = (melody ? 'Melody' : phrase.name) + range
        const edit = drawingChoice(s, delay, 'Taps · ' + name, rhythmLevels(phrase, melody))
        const item = moduleItem(name, edit.choice, () => openField(delay.id, edit.key, false))
        if (edit.current) item.current = true
        return { ...item, hint: thumbnail(points, melody) }
      }
      return points.some((p) => p.tune) ? [itemFor(false), itemFor(true)] : [itemFor(false)]
    })
    entries(list, rhythmTitle, items)
  }
  const selected = bars.findIndex((bar) => step >= bar.start && step < bar.end)
  draw(Math.max(0, selected))
  showPicker(anchor, rhythmTitle, div('fx-header', header), list)
}
