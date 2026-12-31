import { delayTaps, isImpactSource } from '../../knf/patch/catalog.js'
import { div, gap, icon, row, span } from '../fabric/elements.js'
import { fmt } from '../fabric/parameter.js'
import { svg } from '../fabric/plot.js'
import { hitRule } from '../model/hit_pattern.js'
import { pitchRows, stepPitches } from '../model/pitch_rows.js'
import { tuningScales } from '../model/scales.js'
import { soundingTaps, tapTiming, tapTunes } from '../model/tap_rows.js'
import { drawingChoice } from '../model/choices.js'
import { tapRhythms, rhythmLevels, roomRhythm, strikeRhythms } from '../model/tap_rhythm.js'
import { handStrikes } from '../modules/hit_rows.js'
import { clipboard, editor, hitTargets, param } from './context.js'
import { segments } from './controls.js'
import { endAudition } from './audition.js'
import { moduleItem } from './module_items.js'
import { entries, pickerContent, showPicker } from './module_picker.js'
import { editTiming } from './strike_timing.js'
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

function* phrasesFor(name, phrases, melody = false) {
  for (const phrase of phrases) {
    const range = phrases.length > 1 ? ' · ' + (phrase.first + 1) + '–' + phrase.end : ''
    yield { ...phrase, name: name + range, melody }
  }
}

// Keep the strike reader's direction and gaps. For Dust, ask for one
// more accepted pulse than there are taps to find the end of the cycle.
function* handPatterns(s, hand) {
  const stream = hand.kind === 'dust'
  const end = !stream && s.val(hand, 'clock') ? 100 : undefined
  const hits = handStrikes(hand, delayTaps.length + 1)
  const part = s.owners.get(hand.id)
  const owner = s.byId.get(part?.pad) ?? (s.p.parts.length > 1 ? part : null)
  const name = owner && owner.name !== hand.name ? owner.name + ' · ' + hand.name : hand.name
  const period = stream ? hits.pop()?.at : end
  yield* phrasesFor(name, strikeRhythms(hits, period))

  for (const row of hitTargets(hand)) {
    if (row.kind !== 'steps' || !s.val(row, 'on')) continue
    const rule = hitRule(s, row)
    const count = rule.first - 1 + rule.every * (delayTaps.length + 1)
    const marks = !stream && !row.direction ? hits : handStrikes(hand, count, row)
    const lines = new Map()
    for (const link of s.p.links) {
      if (link.from !== row.id || !s.val(link, 'on')) continue
      const pitches = stepPitches(s, row, link)
      if (!pitches || pitches.every((n) => n === pitches[0]) || lines.has(String(pitches))) continue
      const phrases = strikeRhythms(marks, end, { pitches, rule, stream, follow: row.order })
      if (phrases.length) lines.set(String(pitches), { phrases, target: s.byId.get(link.to).name })
    }
    for (const { phrases, target } of lines.values()) {
      const suffix = lines.size > 1 ? ' · ' + target : ''
      yield* phrasesFor(hand.name + ' → ' + row.name + suffix, phrases, true)
    }
  }
}

function* patchRhythms(s) {
  for (const m of s.byId.values()) {
    if (m.kind === 'room') {
      const phrase = roomRhythm(m)
      if (phrase) yield { ...phrase, name: m.name }
    } else if (isImpactSource(m)) yield* handPatterns(s, m)
  }
}

export const hasTapPatterns = (s, m) =>
  s.p.seq.events.length > 0 || soundingTaps(s, m).length > 1 || !patchRhythms(s).next().done

export function chooseTaps(anchor, delay) {
  const s = editor.session
  const bars = tapRhythms(s.p)
  const taps = soundingTaps(s, delay)
  const modules = [...patchRhythms(s)].map(({ name, points, melody }) =>
    rhythm(name, points, melody)
  )
  const tabs = []
  if (bars.length) tabs.push('Pattern')
  if (modules.length) tabs.push('Modules')
  const timing = taps.length > 1 && tapTiming(taps)
  if (taps.length > 1) tabs.push('Tune')
  if (timing) tabs.push('Timing')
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
    items.push(...pitchRows(s, delay, { shape: clipboard.motion?.shape }))
    const sets = tuningScales(s, delay)
    return tapTunes(taps, items, sets).map(({ name, values, steps }) =>
      item(name, values, steps.map((n) => fmt(n)).join(' '))
    )
  }

  const step = s.p.seq.events.find((e) => e.id === editor.view.event)?.step
  let index = Math.max(
    0,
    bars.findIndex((bar) => step >= bar.start && step < bar.end)
  )
  let tab = modules.some((m) => m.current) ? 'Modules' : tabs[0]
  let roll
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
    target.textContent = tuning ? 'Pitch only' : param(delay, 'time').format()
    ruler.hidden = tab === 'Modules' || tab === 'Timing' || bars.length <= 1
    if (tab === 'Timing') {
      const edit = (changes) => drawingChoice(s, delay, 'Time taps', timing.values(changes)).choice
      roll ??= editTiming(timing, edit)
      return pickerContent(list, roll)
    }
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
