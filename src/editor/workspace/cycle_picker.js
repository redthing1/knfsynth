import { button, cmd, div, gap, icon, row, short, span } from '../fabric/elements.js'
import { editable } from '../fabric/input.js'
import { popup } from '../fabric/menu.js'
import { Parameter, fmt, ms } from '../fabric/parameter.js'
import { canvas, wavePath } from '../fabric/plot.js'
import { cyclePart } from '../model/capture.js'
import { preview } from '../model/preview.js'
import { notes } from '../model/notes.js'
import { captureWave, cycleFrame, extractWave } from '../model/wave_capture.js'
import { cycleScale } from '../model/wavetable.js'
import { cycleTrace } from '../modules/table/spectrum.js'
import { audition } from './audition.js'
import { newPart } from './build.js'
import { clipboard, editor, part, sounding } from './context.js'
import { segments } from './controls.js'
import { triggerAge } from './live.js'
import { say } from './messages.js'
import { inspectCandidates } from './model_comparison.js'
import { oscillatorView } from './oscillator.js'

function accept(frame, kind, done) {
  try {
    if (kind) newPart((s) => cyclePart(s, frame, kind), { drawing: kind === 'bank' })
    else {
      clipboard.cycle = frame.samples
      say('Copied frame')
    }
    done?.()
  } catch (error) {
    say(error.message)
  }
}

export function fromCycle(visible, tone, transpose) {
  const frame = cycleFrame(visible, tone, transpose)
  return [
    cmd('Copy frame', () => accept(frame)),
    cmd('Add as Wavetable', () => accept(frame, 'table')),
    cmd('Add as Partials', () => accept(frame, 'bank'))
  ]
}

export function keepWave(m) {
  // grab the sounding controls now. the key can be released while
  // the menu is still open, and rendering belongs to the chosen action.
  const owner = part(m.id)
  const live = editor.audio?.info
  const info = !live?.preview && triggerAge(live, owner) >= 0 ? live : null
  const frame = oscillatorView(owner, m).frame(info)
  frame.played = frame.key - sounding(owner.amp, 'pitch', info)
  return cmd('Keep wave…', (anchor) => {
    try {
      chooseCycle(anchor, m.name, captureWave(frame))
    } catch (error) {
      say(error.message)
    }
  })
}

function chooseCycle(anchor, name, take) {
  const { samples, rate, clocks } = take
  const length = (samples.length * 1000) / rate
  const position = new Parameter({ name: 'Position', max: length, initial: length / 2, format: ms })
  const overview = canvas('Slide the cycle', 'tone-wave')
  overview.trace('recording')(wavePath(samples, true))
  const highlight = overview.trace('capture-window')
  const plot = canvas('One turn of the new waveform', 'captured-wave')
  const trace = cycleTrace(plot)
  const pitch = span('capture-pitch')
  const close = icon('Cancel', 'close', () => dialog.close())
  const head = row('tone-head', span('', name), gap(), pitch, close)
  let choice = take.choice
  let frame, pending

  const actions = cycleActions(
    () => {
      read()
      return frame
    },
    () => dialog.close()
  )

  function read() {
    if (pending == null) return
    cancelAnimationFrame(pending)
    pending = null
    const wave = extractWave(take, choice, position.fraction())
    const x = (360 * wave.first) / samples.length
    const width = (360 * wave.period) / samples.length
    highlight('M' + x + ' 0h' + width + 'V100H' + x + 'Z')
    const cycle = wave.frame.samples
    const audible = cycle.some((v) => Math.abs(v) > 1e-5)
    frame = audible ? { ...wave.frame, name } : null
    actions.enable(audible)
    trace(cycle, cycleScale(cycle, true))
    plot.text(audible ? '' : 'Silent')
  }

  overview.parameter = position
  overview.paint = () => {
    pending ??= requestAnimationFrame(() => {
      read()
      actions.hearing.refresh({ sustain: true })
    })
  }
  editable(overview, { horizontal: true, rail: overview, seek: true })
  overview.addEventListener('keydown', actions.hearing.hold)
  const disconnect = position.watch(overview.paint)
  const steps = cycleSteps(clocks, take.choice, (next) => {
    choice = next
    pitch.textContent = notes.format(choice.hz) + ' · ' + fmt(choice.hz) + ' Hz'
    overview.paint()
  })
  read()
  const picker = div('tone-picker cycle-picker', head, overview, plot, steps, actions.bar)
  const dialog = popup(anchor, 'Keep wave · ' + name, picker)
  dialog.addEventListener('close', () => {
    disconnect()
    overview.cancel()
    cancelAnimationFrame(pending)
    actions.hearing.stop()
  })
  overview.focus()
}

function cycleActions(read, close) {
  const { session } = editor
  function listen(kind) {
    const frame = read()
    if (!frame) throw Error('Choose a cycle with sound')
    let part
    const candidate = preview(session, null, (p) => {
      const layer = cyclePart({ p, pad: session.pad }, frame, kind)
      part = session.localize(layer, session.pad, p)
    })
    return { ...candidate, parts: [part], solo: part.id }
  }

  const hearing = audition(
    () => listen('table'),
    (error) => say(error.message)
  )
  const add = (kind) => {
    const frame = read()
    if (!frame) return
    hearing.stop()
    accept(frame, kind, close)
  }
  const copy = button('Copy frame', { action: () => add() })
  const table = short('Add as Wavetable', '+ Wavetable', () => add('table'))
  const bank = short('Add as Partials', '+ Partials', () => add('bank'))
  const compare = inspectCandidates(['table', 'bank'], listen)
  compare(table, 0)
  compare(bank, 1)
  const bar = row('tone-actions', hearing.button, gap(), copy, table, bank)
  function enable(audible) {
    for (const b of [copy, table, bank, hearing.button]) b.disabled = !audible
  }
  return { hearing, bar, enable }
}

function cycleSteps(clocks, initial, select) {
  const counts = div('capture-count')
  let turns = initial.turns
  const first = clocks.find((c) => c.periods.includes(initial))
  function show(clock) {
    const options = clock.periods.map(({ turns }) => ({
      name: turns + (turns === 1 ? ' cycle' : ' cycles'),
      text: String(turns)
    }))
    const index = Math.max(
      0,
      clock.periods.findIndex((p) => p.turns === turns)
    )
    function choose(i) {
      turns = clock.periods[i].turns
      select(clock.periods[i])
    }
    counts.replaceChildren(segments('Cycles', options, options[index].name, (_, i) => choose(i)))
    choose(index)
  }
  const names = clocks.map((clock) => clock.name)
  const source =
    names.length > 1
      ? segments('Cycle length', names, first.name, (_, i) => show(clocks[i]))
      : span('', 'Cycles')
  show(first)
  return row('capture-turns', source, counts)
}
