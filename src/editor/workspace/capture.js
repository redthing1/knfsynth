import { delayTaps, grainRead, orbitRead } from '../../knf/patch/catalog.js'
import { $, $$, cmd, icon, mark, short, span } from '../fabric/elements.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { ms } from '../fabric/parameter.js'
import { symbol } from '../fabric/symbols.js'
import {
  cutTake,
  fileTake,
  takeRange,
  takePart,
  addTapDelay,
  addConvolver,
  convolveTake,
  tablePart,
  partialPart,
  bankPart,
  ringPart,
  previewCapture,
  bodyPart,
  fieldPart,
  selectedCut,
  takeTarget,
  takeTargets,
  replaceMaterial
} from '../model/capture.js'
import { tableBank } from '../model/overtones.js'
import { readPeriod } from '../model/wavetable.js'
import { audition } from './audition.js'
import { openAudio } from './audio_file.js'
import { newPart } from './build.js'
import { chooseTone } from './imprint_picker.js'
import { chooseContour } from './contour_picker.js'
import { chooseCut } from './take_picker.js'
import {
  get,
  editor,
  clipboard,
  cycleSelection,
  tempo,
  val,
  waveSettings,
  part,
  soundingPitch,
  pairedBody,
  modeSelection,
  partialSelection
} from './context.js'
import { motion } from './live.js'
import { listen, monitorName } from './listening.js'
import { say } from './messages.js'
import { open, openDrawing, openField } from './navigation.js'

let recording, ready, latestKey

export function captureKey(key) {
  latestKey = key
  if (recording) recording.key ??= key
}

export function fromCut(m) {
  return cmd('From cut…', (anchor) => useTake(anchor, { source: m }))
}

function addBank(name, create, select) {
  const item = apply(name, null, () => newPart(create, { drawing: true, select }))
  const hear = () => previewCapture(editor.session, create)
  item.tool = audition(hear, (e) => say(e.message), name.replace(/^Add /, 'Hear ')).button
  return item
}

export function fromResonator(m, pair) {
  const key = soundingPitch(part(m.id))
  function add(name, partner) {
    const { i, mode } = pair ? { i: partner ? pair.b : pair.a, mode: 'Tune' } : modeSelection(m)
    const select = (b) =>
      Object.assign(partialSelection(b.sources[0], true), { i, anchor: i, mode })
    return addBank(name, (s) => ringPart(s, waveSettings(m), key, partner), select)
  }
  if (!pair && !pairedBody(m)) return [add('Add as Partials', false)]
  return [add('Add A as Partials', false), add('Add B as Partials', true)]
}

export function fromTable(m, single = false) {
  const { row, i } = cycleSelection(m)
  const { rows } = val(m, 'cycles')
  const frame = single || rows[row].frames.length === 1
  const label = frame ? 'Add frame as Partials' : 'Add row as Partials'
  const item = addBank(label, (s) =>
    bankPart(s, tableBank(waveSettings(m), row, frame ? i : undefined))
  )
  if (rows.length > 1) item.hint = 'Row ' + (row + 1)
  if (!frame) item.help = 'X scan before Warp and Unison'
  return item
}

function used(take, copied = false) {
  if (ready?.take !== take) return
  const { point } = ready
  ready = null
  if (!copied && point && point === get(editor.session.monitor)) listen('')
  showCapture()
}

function imprint(name, range, target) {
  return cmd(name + '…', (anchor) => {
    const { take } = range
    chooseTone(anchor, take, target, (copied) => used(take, copied))
  })
}

function contour(name, range, target) {
  return cmd(name + '…', (anchor) => {
    const { take } = range
    chooseContour(anchor, take, target, () => used(take))
  })
}

export function shapeFromTake(m, key) {
  if (ready?.take) return contour('Shape from take', ready, { m, key })
}

function apply(name, range, change, create) {
  const item = cmd(name, (_, report = say) => {
    const take = range?.take
    try {
      change(take)
      if (take) used(take)
    } catch (e) {
      report(e.message)
      return false
    }
  })
  item.create = create
  return item
}

function showTaps(m) {
  const tap = delayTaps.find((t) => val(m, t.level))
  openField(m.id, tap.level, false)
}

export function useIn(m) {
  const shape = ready?.take && takeTarget(m)
  if (shape) return replace(m, ready, shape + ' from take')
}

function replace(m, range, title) {
  if (m.kind === 'contour') return contour(title, range, { m })
  if (m.kind === 'imprint') return imprint(title, range, m)
  const item = apply(title, range, (take) => {
    const target = replaceMaterial(editor.session, m, take)
    if (target.kind === 'echo') showTaps(target)
    else if (target.kind === 'contact') openDrawing(target)
    else if (editor.view.focus !== target.id) open(target.id)
  })
  item.target = m
  return item
}

function useTake(anchor, { target = get(editor.view.focus), source } = {}) {
  const range = source ? takeRange(selectedCut(editor.session, source)) : ready
  const targets = takeTargets(editor.session, source).map((m) => {
    const shape = takeTarget(m)
    const title = m.name === shape ? shape : m.name + ' · ' + shape
    return {
      ...replace(m, range, title),
      name: title,
      current: m === target,
      hint: part(m.id)?.name
    }
  })
  chooseCut(anchor, range, takeCommands(range, !!source), targets)
}

function takeCommands(range, from) {
  const delay = (s, take) => addTapDelay(s, take, tempo())
  const add = (name, create) =>
    apply(name, range, (take) => newPart((s) => create(s, take)), create)
  const items = [
    add('Wavetable', tablePart),
    add('Partials', partialPart),
    add('Noise field', fieldPart),
    add('Resonator · Tap', bodyPart),
    add('Resonator · Brush', (s, t) => bodyPart(s, t, 'field')),
    contour('Contour', range),
    imprint('Imprint', range),
    apply('Convolver', range, (take) => open(convolveTake(editor.session, take).id), addConvolver),
    apply(
      'Delay taps',
      range,
      (take) => {
        const s = editor.session
        showTaps(s.edit('Add Delay', () => delay(s, take)))
      },
      delay
    )
  ]
  if (from) {
    items.push(
      apply('Copy cut as frame', range, (take) => {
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

function available() {
  if (!recording && !ready) return true
  say('Finish the current take first')
  return false
}

export function openTake(file, id = editor.view.focus) {
  if (!available()) return
  const target = get(id) ?? editor.session.p.main
  return openAudio(target, file, (clip) => {
    if (!available()) return
    ready = takeRange(fileTake(clip))
    showCapture()
    useTake($('#capture button'), { target })
  })
}

// Hold already has a deliberate cut, including its silence. Put those
// original samples into the same editor as Catch, before any pitch change.
export function keepHeld(m) {
  if (!editor.audio?.capture?.held) return
  return short('Keep the held cut as a mono take', 'Keep', () => {
    if (available()) start(true, m)
  })
}

async function start(recent = false, held) {
  const s = editor.session
  const point = get(s.monitor)
  const title = held ? (get(held.listen)?.name || held.name) + ' · Held' : monitorName() || s.p.name
  const active = recent ? { recent, choose: true, key: held ? val(held, 'root') : latestKey } : {}
  recording = active
  showCapture()
  try {
    const capture = editor.audio.capture
    const result = await (held
      ? capture.held(held.id)
      : recent
        ? capture.recent()
        : capture.start())
    if (result && recording === active) {
      if (held && !result.samples.length) throw Error('Play an input and catch it with a key first')
      ready = takeRange(cutTake(result, title, active.key ?? editor.view.note, !!held))
      if (!held) ready.point = point
    }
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
  if (!recording && !ready)
    items.push(
      cmd('Catch recent audio…', () => start(true)),
      cmd('Open audio…', () => openTake(), 'folder')
    )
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

export function catchButton() {
  return short('Catch recent audio', 'Catch', () => start(true), 'key catch-recent')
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
