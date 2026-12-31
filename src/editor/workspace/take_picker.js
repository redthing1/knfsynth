import { div, row, short, span } from '../fabric/elements.js'
import { openCommands, optionList, popup } from '../fabric/menu.js'
import { hearTake, takeTrials } from '../model/capture.js'
import { media, sampleExtent } from '../model/material.js'
import { audition, listening } from './audition.js'
import { editor } from './context.js'
import { say } from './messages.js'
import { takeTrim } from './take_trim.js'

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
  if (!sampleExtent(source)) return say('Choose a longer take')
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
  const { header, cursor } = takeTrim(range, hearing, stop, seq)
  hearing.draw = (info) => cursor(info?.cursor?.[reader] ?? -1)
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
