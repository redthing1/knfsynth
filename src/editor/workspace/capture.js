import { grainRead, orbitRead } from '../../knf/patch/catalog.js'
import { $, $$, cmd, icon, mark, short, span } from '../fabric/elements.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { ms } from '../fabric/parameter.js'
import { symbol } from '../fabric/symbols.js'
import {
  cutTake,
  takeRange,
  takePart,
  convolveTake,
  tablePart,
  partialPart,
  bankPart,
  cyclePart,
  bodyPart,
  fieldPart,
  selectedCut,
  takeTarget,
  replaceMaterial
} from '../model/capture.js'
import { cycleBank, tableBank } from '../model/overtones.js'
import { limitEnergy, readPeriod } from '../model/wavetable.js'
import { newPart } from './build.js'
import { chooseTone } from './imprint_picker.js'
import { chooseContour } from './contour_picker.js'
import { chooseCut } from './take_picker.js'
import { get, editor, clipboard, cycleSelection, val, waveSettings } from './context.js'
import { motion } from './live.js'
import { monitorName } from './listening.js'
import { say } from './messages.js'
import { open } from './navigation.js'

let recording, ready, latestKey

export function captureKey(key) {
  latestKey = key
  if (recording) recording.key ??= key
}

export function fromCut(m) {
  return cmd('From cut…', (anchor) => useTake(anchor, m))
}

function addBank(name, make) {
  return apply(name, null, () => {
    const source = make()
    newPart((s) => bankPart(s, source), { drawing: true })
  })
}

export function fromTable(m, single = false) {
  const { row, i } = cycleSelection(m)
  const { rows } = val(m, 'cycles')
  const frame = single || rows[row].frames.length === 1
  const label = frame ? 'Add frame as Partials' : 'Add row as Partials'
  const item = addBank(label, () => tableBank(waveSettings(m), row, frame ? i : undefined))
  if (rows.length > 1) item.hint = 'Row ' + (row + 1)
  if (!frame) item.help = 'Follow the main X scan before Warp and Unison'
  return item
}

export function fromCycle(visible, { level, pan }, transpose) {
  // the note can change or end before the player chooses a command.
  const samples = Array.from(visible)
  limitEnergy(samples)
  const frame = { samples, level, pan, transpose }
  return [
    cmd('Copy frame', () => {
      clipboard.cycle = samples
      say('Copied frame')
    }),
    apply('Add as Wavetable', null, () => newPart((s) => cyclePart(s, frame))),
    addBank('Add as Partials', () => cycleBank(frame))
  ]
}

function used(take) {
  if (ready?.take !== take) return
  ready = null
  showCapture()
}

function imprint(name, take, target) {
  return cmd(name + '…', (anchor) => chooseTone(anchor, take, target, () => used(take)))
}

function contour(name, take, target) {
  return cmd(name + '…', (anchor) => chooseContour(anchor, take, target, () => used(take)))
}

export function shapeFromTake(m, key) {
  if (ready?.take) return contour('Shape from take', ready.take, { m, key })
}

function apply(name, take, change) {
  return cmd(name, () => {
    try {
      change()
      if (take) used(take)
    } catch (e) {
      say(e.message)
    }
  })
}

export function useIn(m, focused = false, take = ready?.take) {
  if (take && m?.kind === 'contour')
    return contour(focused ? 'Replace curve · ' + m.name : 'Curve from take', take, { m })
  if (take && m?.kind === 'imprint')
    return imprint(focused ? 'Replace tone · ' + m.name : 'Tone from take', take, m)
  const shape = take && takeTarget(m)
  if (!shape) return
  const title = focused ? 'Replace ' + shape.toLowerCase() + ' · ' + m.name : shape + ' from take'
  return apply(title, take, () => replaceMaterial(editor.session, m, take))
}

function useTake(anchor, from) {
  if (from)
    return openCommands(anchor, 'From cut', takeCommands(selectedCut(editor.session, from), true))
  chooseCut(anchor, ready, takeCommands)
}

function takeCommands(take, from) {
  const add = (name, create) => apply('Add ' + name, take, () => newPart((s) => create(s, take)))
  const items = [
    add('Wavetable', tablePart),
    add('Partials', partialPart),
    add('Resonator', bodyPart),
    add('Noise field', fieldPart)
  ]
  const focus = get(editor.view.focus)
  if (from || focus?.kind !== 'contour') items.push(contour('Contour', take))
  if (from || focus?.kind !== 'imprint') items.push(imprint('Imprint', take))
  if (from || focus?.kind !== 'convolve')
    items.push(apply('Add Convolver', take, () => open(convolveTake(editor.session, take).id)))
  if (from) {
    items.push(
      apply('Copy cut as frame', take, () => {
        clipboard.cycle = readPeriod(take.samples)
        say('Copied cut · paste in a wavetable')
      })
    )
  } else {
    items.unshift(
      add('Sample', takePart),
      add('Grains', (s, t) => takePart(s, t, grainRead)),
      add('Orbit', (s, t) => takePart(s, t, orbitRead))
    )
    const replace = useIn(focus, true, take)
    if (replace) items.push(replace)
  }
  return items
}

function finish() {
  if (recording) {
    recording.choose = true
    editor.audio.capture.stop()
  }
}

export function cancelCapture() {
  recording = null
  editor.audio?.capture.cancel()
  showCapture()
}

async function start(recent = false) {
  const s = editor.session
  const title = monitorName() || s.p.name
  const active = recent ? { recent, choose: true, key: latestKey } : {}
  recording = active
  showCapture()
  try {
    const capture = editor.audio.capture
    const result = await (recent ? capture.recent() : capture.start())
    if (result && recording === active)
      ready = takeRange(cutTake(result, title, active.key ?? editor.view.note))
  } catch (e) {
    say(e.message)
  } finally {
    if (recording === active) {
      recording = null
      showCapture()
      if (ready && active.choose) useTake($('#capture button'))
    }
  }
}

function captureAction() {
  if (recording?.recent) return cmd('Cancel capture', cancelCapture, 'close')
  if (recording) return cmd('Stop capture', finish, 'stop')
  if (ready) return cmd('Use take…', useTake)
  return cmd('Capture audio', () => start(), 'record')
}

export function captureActions() {
  const items = [captureAction()]
  if (!recording && !ready) items.push(cmd('Catch recent audio…', () => start(true)))
  return items
}

function showButton(b) {
  const action = captureAction()
  mark(b, action.name)
  b.classList.toggle('capturing', !!recording)
  b.replaceChildren(symbol(action.icon || 'record'))
}

export function captureButton() {
  const b = icon('', '', () => captureAction().action(b), 'icon capture-output')
  onContext(b, (_, point) => openCommands(b, 'Capture', captureActions(), point))
  showButton(b)
  return b
}

export function showCapture() {
  for (const b of $$('.capture-output')) showButton(b)
  const bar = $('#capture')
  if (!bar) return
  bar.hidden = !recording && !ready
  bar.replaceChildren()
  if (recording?.recent) {
    bar.append(short('Cancel capture', 'Catching…', cancelCapture, 'flat'))
  } else if (recording) {
    const elapsed = span('', '0.0 s')
    const stop = short('Stop capture', elapsed, finish, 'flat capturing')
    stop.prepend(symbol('stop'))
    motion(stop, (m) => {
      elapsed.textContent = (m.captured ?? editor.audio.capture.seconds).toFixed(1) + ' s'
    })
    bar.append(stop, icon('Cancel capture', 'close', cancelCapture))
  } else if (ready) {
    const { samples, rate, title } = ready.source
    const time = ms((1000 * samples.length) / rate)
    const use = short('Use take · ' + title, 'Take · ' + time, () => useTake(use), 'flat')
    use.append(symbol('down'))
    bar.append(
      use,
      icon('Discard take', 'close', () => {
        ready = null
        showCapture()
      })
    )
  }
}
