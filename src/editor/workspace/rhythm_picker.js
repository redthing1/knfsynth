import { delayTaps, isImpactSource } from '../../knf/patch/catalog.js'
import { div, gap, icon, row, span } from '../fabric/elements.js'
import { svg } from '../fabric/plot.js'
import { drawingChoice } from '../model/choices.js'
import { tapRhythms, rhythmLevels, roomRhythm, strikeRhythms } from '../model/tap_rhythm.js'
import { handStrikes } from '../modules/hit_rows.js'
import { editor, param } from './context.js'
import { segments } from './controls.js'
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

export const rhythmTitle = 'Borrow rhythm'

// Read the same strike positions as the hit picker, including a backwards
// rake. One extra Dust hit tells us how long the last gap should be.
function* patchRhythms(s) {
  for (const m of s.byId.values()) {
    if (m.kind === 'room') {
      const phrase = roomRhythm(m)
      if (phrase) yield { ...phrase, name: m.name }
      continue
    }
    if (!isImpactSource(m)) continue
    if (m.kind === 'contact' && s.val(m, 'contacts').length < 2) continue
    const hits = handStrikes(m, delayTaps.length + 1)
    const end = m.kind === 'dust' ? hits.pop()?.at : s.val(m, 'clock') ? 100 : undefined
    const phrases = strikeRhythms(hits, end)
    const b = s.owners.get(m.id)
    const source = s.byId.get(b?.pad) ?? (s.p.parts.length > 1 ? b : null)
    const name = source && source.name !== m.name ? source.name + ' · ' + m.name : m.name
    for (const phrase of phrases) {
      const range = phrases.length > 1 ? ' · ' + (phrase.first + 1) + '–' + phrase.end : ''
      yield { ...phrase, name: name + range }
    }
  }
}

export const hasRhythm = (s) => s.p.seq.events.length > 0 || !patchRhythms(s).next().done

export function chooseRhythm(anchor, delay) {
  const s = editor.session
  const bars = tapRhythms(s.p)
  const modules = [...patchRhythms(s)].map((phrase) => itemFor(phrase))
  if (!bars.length && !modules.length) return

  function itemFor(phrase, name = phrase.name, melody = false) {
    const edit = drawingChoice(s, delay, 'Taps · ' + name, rhythmLevels(phrase, melody))
    const item = moduleItem(name, edit.choice, () => openField(delay.id, edit.key, false))
    if (edit.current) item.current = true
    return { ...item, hint: thumbnail(phrase.points, melody) }
  }

  const step = s.p.seq.events.find((e) => e.id === editor.view.event)?.step
  let index = Math.max(
    0,
    bars.findIndex((bar) => step >= bar.start && step < bar.end)
  )
  const list = div('')
  const title = span('')
  const back = icon('Previous bar', 'prev', () => draw(false, index - 1))
  const forward = icon('Next bar', 'next', () => draw(false, index + 1))
  const ruler = row('add-as', back, title, forward)
  const fromPatch = !bars.length || modules.some((m) => m.current)
  const tabs = ['Pattern', 'Modules']
  const selected = fromPatch ? tabs[1] : tabs[0]
  const source =
    bars.length && modules.length
      ? segments('Borrow from', tabs, selected, (_, i) => draw(i === 1))
      : span('', selected)
  const header = div(
    'fx-header',
    row('add-as', source, gap(), span('', '→ ' + param(delay, 'time').format())),
    ruler
  )
  function draw(fromPatch, barIndex = index) {
    endAudition()
    ruler.hidden = fromPatch || bars.length <= 1
    if (fromPatch) return entries(list, rhythmTitle, modules)
    index = barIndex
    back.disabled = index === 0
    forward.disabled = index === bars.length - 1
    const bar = bars[index]
    title.textContent = 'Bar ' + bar.number + ' · ' + bar.meter
    const items = bar.phrases.flatMap((phrase) => {
      const { first, end, points } = phrase
      const range = first === bar.start && end === bar.end ? '' : ' · ' + (first + 1) + '–' + end
      const rhythm = itemFor(phrase, phrase.name + range)
      if (!points.some((p) => p.tune)) return [rhythm]
      const melody = s.p.pads.length ? phrase.name + ' · Melody' : 'Melody'
      return [rhythm, itemFor(phrase, melody + range, true)]
    })
    entries(list, rhythmTitle, items)
  }
  draw(fromPatch)
  showPicker(anchor, rhythmTitle, header, list)
}
