import { math } from '../../host/wasm/module.js'
import { fields, defs, holdsStrength, limits, readsHits } from '../../knf/patch/catalog.js'
import { div, mark, row, span } from '../fabric/elements.js'
import { resetGesture } from '../fabric/input.js'
import { canvas, plotPoint, fill } from '../fabric/plot.js'
import { contact } from '../model/contact.js'
import { positions } from '../model/contact_surface.js'
import { clamp } from '../model/patch.js'
import { contactShapes, performance, points, raking } from '../modules/contact/state.js'
import { hitInput } from '../modules/hit_input.js'
import { triggerFields } from '../modules/trigger.js'
import { inputButton } from '../workspace/assignments.js'
import { get, signal, tempo, val } from '../workspace/context.js'
import { choice, dragAxis, number, pair, plotField } from '../workspace/controls.js'
import { listenInput } from '../workspace/listen_input.js'
import { live, motion, timed } from '../workspace/live.js'

const y = (level) => 0.93 - clamp(level) * 0.86

// At rest show one pass of the hand, or the opening of the actual Dust roll.
// During playback the live trace includes changes in pressure and speed.
function strikes(m) {
  const hand = get(m.triggerFrom)
  if (hand?.kind === 'contact') {
    const model = performance(hand)
    const rows = contactShapes(hand, model)
    const rake = raking(hand)
    if (rake) {
      const way = val(hand, 'direction')
      if (way && m.direction && way !== m.direction) return []
      const places = positions(points(hand))
      const back = (way || m.direction) === 2
      rows.forEach((row, i) => (row.at = back ? 100 - places[i] : places[i]))
    }
    return contact.order(rows, rake ? 0 : model.rate / 1000).map((i) => rows[i])
  }
  if (hand?.kind !== 'dust') return []
  const dust = { scatter: val(hand, 'scatter'), sync: val(hand, 'sync'), seed: val(hand, 'seed') }
  const { impacts } = math.dustImpacts(dust, 0, limits.contacts)
  let at = 0
  const rows = []
  for (let i = 0; i < impacts.length; i += 2) {
    rows.push({ at, level: impacts[i] })
    at += impacts[i + 1]
  }
  return rows
}

function caughtSteps(m) {
  const rows = strikes(m)
  const end = rows.at(-1)?.at || 1
  const strength = holdsStrength(m)
  const base = y(strength ? 0 : val(m, 'level') * 0.01)
  let hits = ''
  let output = plotPoint(0, base)
  rows.forEach(({ at, level }, i) => {
    const x = 0.02 + (0.89 * at) / end
    const height = y(Math.abs(level))
    const stem = plotPoint(x, 0.93, true) + plotPoint(x, height, false)
    if (math.playsHit(i + 1, m)) {
      hits += stem + 'm-3 0h6'
      output += 'H' + (360 * x).toFixed(2) + plotPoint(x, strength ? height : base, false)
    } else hits += stem
  })
  return { hits, output: output + 'H360' }
}

function response(m) {
  const follow = m.kind === 'follower'
  const steps = m.kind === 'hold'
  const seconds = steps ? 2 : 1
  const plot = canvas('', 'response ' + m.kind)
  const source = plot.trace('signal-in')
  const target = plot.trace()
  const recent = []
  let last, preview
  let across, up

  function example() {
    if (readsHits(m)) {
      const { hits, output } = caughtSteps(m)
      source(hits)
      target(output)
      plot.classList.remove('preview')
      preview = true
      return
    }
    const settings = { kind: m.kind, bpm: tempo() }
    for (const key of fields[m.kind]) settings[key] = val(m, key)
    if (Object.keys(settings).every((key) => preview?.[key] === settings[key])) return
    preview = settings
    const samples = math.follow(settings, seconds, settings.bpm)
    const path = (data) => {
      let trace = ''
      for (let i = 0; i < data.length; i++) trace += plotPoint(i / (data.length - 1), y(data[i]))
      return trace
    }
    source(fill(path(samples.input)))
    target(path(samples.output))
    plot.classList.add('preview')
  }

  timed(plot, () => {
    if (follow) [across, up] = ['r', 'sense']
    else if (!steps) [across, up] = ['a', 'r']
    else {
      const clock = val(m, 'clock')
      across = ['division', 'trigger', 'level', 'every'][clock]
      up = readsHits(m) ? 'first' : clock === 1 ? 'threshold' : 'level'
    }
    const name = (key) => defs[m.kind][key].name
    mark(plot, across === up ? name(up) : name(across) + ' ↔ · ' + name(up) + ' ↕')
    if (!recent.length) example()
  })
  motion(plot, (info) => {
    // Use audio time so a beat stays the same width across skipped frames.
    const now = info.seconds
    const levels = info.levels?.[m.id]
    const input =
      follow || holdsStrength(m) ? (levels?.input ?? 0) : signal(m, 'level', info.controls) * 0.01
    const output = (follow ? levels?.output : info.x?.[m.id]) ?? 0
    if (now < last || now - last > seconds) {
      last = undefined
      recent.length = 0
    }
    if (follow ? Math.max(input, output) > 0.001 : info.count) last = now
    if (last == null && !info.count && !info.playing) {
      recent.length = 0
      if (!preview) example()
      return
    }
    if (preview) {
      preview = null
      plot.classList.remove('preview')
    }
    while (recent.length && (recent[0].time < now - seconds || recent[0].time > now)) recent.shift()
    if (recent.at(-1)?.time !== now) recent.push({ time: now, input, output })
    const start = 1 - (now - recent[0].time) / seconds
    let raw = plotPoint(0, y(0)) + plotPoint(Math.max(0, start - 0.01), y(0), false)
    let result = raw
    for (const p of recent) {
      const x = 1 - (now - p.time) / seconds
      raw += plotPoint(x, y(p.input), false)
      if (steps) result += 'H' + (360 * x).toFixed(2)
      result += plotPoint(x, y(p.output), false)
    }
    source(fill(raw))
    target(result)
  })
  plotField(plot, m, ({ x }) => (x < 0.5 ? across : up))
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  return dragAxis(
    plot,
    m,
    m.name,
    () => across,
    () => up
  )
}

function input(m, key) {
  const field = number(m, key)
  const label = defs[m.kind][key].name
  const { button } = inputButton(m, key, field, label)
  const caption = span('pair-name', label)
  const line = row('extras combine-input', caption, button, field)
  if (m.kind !== 'hold' || key !== 'level') return line
  const value = choice(m, 'input', { arrows: false, icon: 'down' })
  const held = motion(span('held-value'), (info) => {
    if (held.hidden) return
    const level = info.x?.[m.id]
    const out = level == null ? '–' : Math.round(level * 100) + '%'
    if (out !== held.textContent) held.textContent = out
  })
  line.prepend(value)
  line.append(held)
  return live(line, () => {
    value.hidden = !readsHits(m)
    caption.hidden = readsHits(m)
    button.hidden = field.hidden = holdsStrength(m)
    held.hidden = !holdsStrength(m)
  })
}

function capture(m, display) {
  const period = row('tempo', choice(m, 'division', { arrows: false }))
  const trigger = input(m, 'trigger')
  const group = div('mini-fields capture', period, trigger)
  const edge = triggerFields(m)
  return live(row('mod-mid', display, group, edge, hitInput(m)), () => {
    const clock = val(m, 'clock')
    group.hidden = clock !== 0 && clock !== 1
    period.hidden = clock !== 0
    trigger.hidden = edge.hidden = clock !== 1
  })
}

export function responsePanel(m) {
  const graph = response(m)
  if (m.kind !== 'follower') {
    const display = div('display', graph, input(m, 'level'))
    if (m.kind === 'hold') return capture(m, display)
    return row('mod-mid', display, div('mini-fields', pair(m, 'a'), pair(m, 'r')))
  }
  const attack = pair(m, 'a')
  const width = pair(m, 'window')
  const controls = div('mini-fields', pair(m, 'sense'), attack, width, pair(m, 'r'))
  return row(
    'mod-mid',
    div('display', graph, row('extras follow-input', listenInput(m))),
    live(controls, () => {
      attack.hidden = !!val(m, 'type')
      width.hidden = !attack.hidden
    })
  )
}
