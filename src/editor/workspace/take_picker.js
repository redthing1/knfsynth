import { select } from '../fabric/controls.js'
import { div, mark, row, short, span } from '../fabric/elements.js'
import { optionList, popup } from '../fabric/menu.js'
import { Parameter } from '../fabric/parameter.js'
import { hearTake, takeTrials } from '../model/capture.js'
import { media, sampleExtent } from '../model/material.js'
import { audition, listening } from './audition.js'
import { editor } from './context.js'
import { say } from './messages.js'
import { takeTrim } from './take_trim.js'

function replacement(targets, use, tool, stop) {
  if (!targets.length) return
  let item = targets.find((t) => t.current) ?? targets[0]
  const listen = tool((trials, take) => trials.replace(take, item.target))
  const apply = short('Replace', 'Replace', () => use(item))

  function show(target) {
    item = target
    listen.hidden = !item.target
    mark(listen, 'Hear ' + item.name)
    apply.textContent = item.target ? 'Replace' : 'Replace…'
    mark(apply, 'Replace · ' + item.name)
  }
  show(item)
  if (targets.length === 1) return row('cut-replace', span('cut-target', item.name), listen, apply)

  const destination = new Parameter({
    name: 'Destination',
    options: targets.map(({ name, hint }) => ({ name, hint })),
    initial: targets.indexOf(item),
    change: ({ value }) => {
      stop()
      show(targets[value])
    }
  })
  return row('cut-replace', select(destination, { arrows: false, icon: 'down' }), listen, apply)
}

export function chooseCut(anchor, range, items, targets) {
  const { source } = range
  const { device, seq } = editor.session.p
  if (!sampleExtent(source)) return say('Choose a longer take')
  let preview, reader
  const trials = takeTrials(editor.session)
  const loop = listening()
  const issue = span('cut-issue')
  issue.setAttribute('role', 'status')
  function report(message) {
    issue.textContent = message
  }
  const failed = (error) => report(error.message)
  function tool(prepare, name = 'Hear') {
    const trial = audition(() => prepare(trials, range.take), failed, name)
    trial.loop = loop
    return trial.button
  }
  for (const item of items) {
    if (!item.create) continue
    item.tool = tool((trials, take) => trials.hear(take, item.create), 'Hear ' + item.name)
  }
  const hearing = audition(() => {
    if (!range.take) return report('Choose a cut with sound')
    preview ??= media.preview(source)
    const trial = hearTake(device, range, preview.id)
    reader = trial.parts[0].sources[0].id
    return trial
  }, failed)
  function stop() {
    report('')
    hearing.stop()
    loop.playing?.stop()
    trials.release()
  }
  const { header, cursor } = takeTrim(range, hearing, stop, seq)
  header.append(issue)
  hearing.draw = (info) => cursor(info?.cursor?.[reader] ?? -1)
  function release() {
    stop()
    preview?.release()
    preview = null
  }
  function use(item) {
    if (!range.take) return report('Choose a cut with sound')
    release()
    if (item.action(anchor, report) !== false) dialog.close()
  }
  const list = optionList(source.title, items, null, (i) => use(items[i]), { columns: 3 })
  const replace = replacement(targets, use, tool, stop)
  const picker = div('module-picker', header, list, replace)
  picker.addEventListener('pointerdown', () => report(''), true)
  picker.fitMenu = list.fitMenu
  const dialog = popup(anchor, source.title, picker)
  dialog.addEventListener('close', release)
  hearing.button.focus()
}
