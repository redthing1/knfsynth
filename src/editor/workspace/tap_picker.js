import { delayTaps, isImpactSource } from '../../knf/patch/catalog.js'
import { div, gap, icon, row, span } from '../fabric/elements.js'
import { fmt } from '../fabric/parameter.js'
import { svg } from '../fabric/plot.js'
import { pitchRows } from '../model/pitch_rows.js'
import { noteSets } from '../model/scales.js'
import { soundingTaps, tapTunes } from '../model/tap_pitch.js'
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
    const low = Math.min(0, ...points.map((p) => p.tune))
    const high = Math.max(0, ...points.map((p) => p.tune))
    const notes = points.map(({ at, tune }) => {
      const y = high === low ? 9 : 16 - (14 * (tune - low)) / (high - low)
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

export const tapTitle = 'Tap patterns'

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

export const hasTapPatterns = (s, m) =>
  s.p.seq.events.length > 0 || soundingTaps(s, m).length > 1 || !patchRhythms(s).next().done

export function chooseTaps(anchor, delay) {
  const s = editor.session
  const bars = tapRhythms(s.p)
  const taps = soundingTaps(s, delay)
  const modules = [...patchRhythms(s)].map(({ name, points }) => rhythm(name, points))
  const tabs = []
  if (bars.length) tabs.push('Pattern')
  if (modules.length) tabs.push('Modules')
  if (taps.length > 1) tabs.push('Tune')
  if (!tabs.length) return

  function item(name, values, hint) {
    const edit = drawingChoice(s, delay, 'Taps · ' + name, values)
    const option = moduleItem(name, edit.choice, () => openField(delay.id, edit.key, false))
    if (edit.current) option.current = true
    option.hint = hint
    return option
  }
  function rhythm(name, points, melody = false) {
    return item(name, rhythmLevels({ points }, melody), thumbnail(points, melody))
  }

  function barItems(bar, tuning) {
    const items = []
    const kit = s.p.pads.length > 0
    for (const { name, first, end, points } of bar?.phrases ?? []) {
      const range = first === bar.start && end === bar.end ? '' : ' · ' + (first + 1) + '–' + end
      if (!tuning) items.push(rhythm(name + range, points))
      if (!points.some((p) => p.tune)) continue
      if (tuning) {
        const label = (kit ? name : 'Melody') + range
        items.push({ name: label, pitches: points.map((p) => p.tune) })
      } else {
        const label = (kit ? name + ' · Melody' : 'Melody') + range
        items.push(rhythm(label, points, true))
      }
    }
    if (!tuning) return items
    items.push(...pitchRows(s, delay))
    const pad = s.padFor(delay) || s.byId.get(s.pad)
    const sets = noteSets(s.p.seq.events, pad?.id)
    return tapTunes(taps, items, sets).map(({ name, values, steps }) => {
      const label = name === 'Pattern' ? (pad?.name || name) + ' scale' : name
      return item(label, values, steps.map((n) => fmt(n)).join(' '))
    })
  }

  const step = s.p.seq.events.find((e) => e.id === editor.view.event)?.step
  let index = Math.max(
    0,
    bars.findIndex((bar) => step >= bar.start && step < bar.end)
  )
  let tab = modules.some((m) => m.current) ? 'Modules' : tabs[0]
  const list = div('')
  const title = span('')
  const back = icon('Previous bar', 'prev', () => draw(tab, index - 1))
  const forward = icon('Next bar', 'next', () => draw(tab, index + 1))
  const ruler = row('add-as', back, title, forward)
  const source =
    tabs.length > 1 ? segments('Tap pattern', tabs, tab, (name) => draw(name)) : span('', tab)
  const target = span('')
  const header = div('fx-header', row('add-as', source, gap(), target), ruler)
  function draw(next, barIndex = index) {
    endAudition()
    tab = next
    index = barIndex
    const tuning = tab === 'Tune'
    target.textContent = tuning ? 'Pitch only' : '→ ' + param(delay, 'time').format()
    ruler.hidden = tab === 'Modules' || bars.length <= 1
    if (tab === 'Modules') return entries(list, tapTitle, modules)
    back.disabled = index === 0
    forward.disabled = index === bars.length - 1
    const bar = bars[index]
    if (bar) title.textContent = 'Bar ' + bar.number + ' · ' + bar.meter
    entries(list, tapTitle, barItems(bar, tuning), { compact: tuning })
  }
  draw(tab)
  showPicker(anchor, tapTitle, header, list)
}
