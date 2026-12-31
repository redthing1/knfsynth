import { math } from '../../host/wasm/module.js'
import { limits } from '../../knf/patch/catalog.js'
import { number } from '../fabric/controls.js'
import { div, gap, icon, pressed, row, short, span } from '../fabric/elements.js'
import { openCommands, optionList, popup } from '../fabric/menu.js'
import { Parameter, ms } from '../fabric/parameter.js'
import { canvas, wavePath } from '../fabric/plot.js'
import { hearTake, takeTrials } from '../model/capture.js'
import { hitCuts } from '../model/captured_motion.js'
import { media, sampleExtent } from '../model/material.js'
import { cycleSteps, meterOf, signature } from '../model/meter.js'
import { audition, listening } from './audition.js'
import { editor, tempo } from './context.js'
import { drag } from './controls.js'
import { cutAt, cutDisplay, moveCut } from './cut.js'
import { say } from './messages.js'

function previews(items, range, target) {
  const trials = takeTrials(editor.session)
  const loop = listening()
  const buttons = []
  for (const item of [...items, target]) {
    if (!item?.create) continue
    const trial = audition(
      () => trials.hear(range.take, item.create),
      (e) => say(e.message),
      item === target ? 'Hear replacement' : 'Hear ' + item.name
    )
    trial.loop = loop
    item.tool = trial.button
    buttons.push(trial)
  }
  return () => {
    for (const trial of buttons) trial.stop()
    trials.release()
  }
}

export function cutMenu(anchor, range, items) {
  const stop = previews(items, range)
  openCommands(anchor, 'From cut', items).addEventListener('close', stop)
}

export function chooseCut(anchor, range, items, target) {
  const { source } = range
  const { device, seq } = editor.session.p
  const length = sampleExtent(source)
  if (!length) return say('Choose a longer take')
  const hits = hitCuts(source)
  const plot = canvas(
    hits.length ? 'Tap a hit · Drag to trim' : 'Drag the cut · Cross the ends to reverse',
    'recording'
  )
  const { wave, draw } = cutDisplay(plot)
  wave(wavePath(source.samples, true))
  const time = span('cut-length')
  const cursor = plot.handle('Position', 'locator')
  cursor(-1, 0)
  let preview, reader
  const stop = previews(items, range, target)
  const hearing = audition(
    () => {
      if (!range.take) return say('Choose a cut with sound')
      preview ??= media.preview(source)
      const trial = hearTake(device, range, preview.id)
      reader = trial.parts[0].sources[0].id
      return trial
    },
    (e) => say(e.message)
  )
  hearing.draw = (info) => cursor(info?.cursor?.[reader] ?? -1, 0)
  const endPoint = (key, name, home) => {
    const p = new Parameter({
      name,
      unit: 'ms',
      max: length,
      initial: (range[key] * length) / 100,
      home,
      format: ms
    })
    p.onValue((p, external) => {
      if (!external)
        select(
          key === 'start' ? (p.value * 100) / length : range.start,
          key === 'end' ? (p.value * 100) / length : range.end
        )
    })
    return p
  }
  const start = endPoint('start', 'Start', 0)
  const end = endPoint('end', 'End', length)
  const hit = hits.length ? short('Last hit', 'Hit', () => playHit(hits.at(-1)), 'flat') : null
  const previous = icon('Previous hit', 'prev', () => playHit(hits[index - 1]))
  const next = icon('Next hit', 'next', () => playHit(hits[index + 1]))
  let index

  function playHit({ start, end }) {
    if (range.start > range.end) select(end, start)
    else select(start, end)
    hearing.play()
  }

  function tapHit(q) {
    // The attack is the easy part to aim for, even just to its left.
    const lead = (q.ev.pointerType === 'touch' ? 500 : 200) / q.w
    const here = 100 * q.x
    const index = hits.findLastIndex((h) => h.start <= here)
    const next = hits[index + 1]
    if (
      index < 0 ||
      (next && next.start - here < Math.min(lead, (next.start - hits[index].start) / 3))
    )
      playHit(next)
    else playHit(hits[index])
  }

  function select(a, b) {
    hearing.stop()
    stop()
    range.start = a
    range.end = b
    start.set((a * length) / 100, true)
    end.set((b * length) / 100, true)
    draw(a / 100, b / 100)
    time.textContent = (a > b ? '← ' : '') + ms((Math.abs(a - b) * length) / 100)
    index = hits.findIndex((h) => h.start === Math.min(a, b) && h.end === Math.max(a, b))
    if (hit) pressed(hit, index >= 0)
    previous.hidden = next.hidden = index < 0
    previous.disabled = index <= 0
    next.disabled = index === hits.length - 1
  }
  select(range.start, range.end)
  drag(
    plot,
    null,
    (q) => cutAt(q, range.start, range.end),
    (q, state) => {
      if (hits.length && !state.moved) {
        state.moved = Math.hypot(q.dx * q.w, q.dy * q.h) >= (q.ev.pointerType === 'touch' ? 4 : 2)
        if (!state.moved) {
          if (q.ev.type === 'pointerup') tapHit(q)
          return
        }
      }
      moveCut(q, state, (key, value) => (range[key] = value))
      select(range.start, range.end)
    },
    (cancel, hit) => {
      if (cancel) select(hit.a, hit.b)
    }
  )

  // Select an exact length at the end. Drag inside to slide it over a different hit.
  const last = (name, text, duration) => {
    const frames = Math.round(duration * source.rate)
    if (frames >= source.samples.length) return
    const a = 100 * (1 - (frames - 1) / (source.samples.length - 1))
    return short(name, text, () => select(a, 100), 'flat')
  }
  const step = math.stepTime(tempo())
  const bars = meterOf(seq)
  const bar = bars[0]
  const buttons = row(
    'cut-options',
    hearing.button,
    span('cut-source', source.title),
    hit,
    last('Last beat', 'Beat', (step * limits.stepsPerWhole) / bar.unit),
    last(
      'Last bar · ' + signature(bar),
      bars.length > 1 ? signature(bar) : 'Bar',
      step * cycleSteps([bar])
    ),
    short('Whole take', 'All', () => select(0, 100), 'flat')
  )
  const times = row('cut-options', number(start), gap(), previous, time, next, gap(), number(end))
  const header = div('fx-header take-trim', buttons, plot, times)
  function release() {
    hearing.stop()
    stop()
    preview?.release()
    preview = null
  }
  function use(item) {
    if (!range.take) return say('Choose a cut with sound')
    release()
    dialog.close()
    item.action(anchor)
  }
  const list = optionList(source.title, items, null, (i) => use(items[i]), { columns: 3 })
  const replace =
    target &&
    row(
      'kf-option cut-replace',
      short(target.name, span('', target.name), () => use(target), 'menu-item'),
      target.tool
    )
  const picker = div('module-picker', header, list, replace)
  picker.fitMenu = list.fitMenu
  const dialog = popup(anchor, source.title, picker)
  dialog.addEventListener('close', release)
  hearing.button.focus()
}
