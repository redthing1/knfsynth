import { number } from '../fabric/controls.js'
import { button, div, gap, icon, row, span } from '../fabric/elements.js'
import { editable } from '../fabric/input.js'
import { popup } from '../fabric/menu.js'
import { Parameter, ms } from '../fabric/parameter.js'
import { canvas, wavePath } from '../fabric/plot.js'
import { takePosition } from '../model/capture.js'
import { chain } from '../model/chain.js'
import { copyImprint, imprintChoice } from '../model/choices.js'
import { imprintAt } from '../model/imprint.js'
import { toneDisplay } from '../modules/imprint.js'
import { audition, listening } from './audition.js'
import { clipboard, editor } from './context.js'
import { say } from './messages.js'
import { open } from './navigation.js'

export function chooseTone(anchor, take, target, used) {
  const s = editor.session
  const { samples, rate } = take
  if (samples.length < 3) return say('Choose a longer cut')
  const length = (1000 * samples.length) / rate
  const time = new Parameter({
    name: 'Position',
    unit: 'ms',
    max: length,
    initial: (length * takePosition(samples, rate)) / 100,
    format: ms
  })
  const view = canvas('Position', 'tone-wave')
  view.trace('recording')(wavePath(samples, true))
  const cursor = view.trace('selection')
  const { plot, draw } = toneDisplay('Tone at cursor')
  let source, frame
  const room = !!target || chain.freeSlots(s.p) > 0
  const make = () => imprintChoice(s, source, target)
  const hearing = audition(
    () => {
      read()
      if (source) return make().hear()
    },
    (error) => say(error.message)
  )
  hearing.loop = listening()
  function accept(copy) {
    read()
    if (!source) return
    hearing.stop()
    try {
      if (copy) {
        clipboard.processor = copyImprint(source)
        say('Imprint copied · paste from Shared → + FX')
      } else {
        const fx = make().commit()
        open(fx.id)
      }
      dialog.close()
      used()
    } catch (error) {
      say(error.message)
    }
  }

  const copy = button('Copy FX', { action: () => accept(true) })
  const add = button(target ? 'Replace tone' : 'Add to shared', { action: () => accept(false) })
  const name = target ? 'Tone · ' + target.name : 'Imprint'
  const close = icon('Cancel', 'close', () => dialog.close())
  const top = row('tone-head', span('', name), gap(), number(time), close)
  const bottom = row('tone-actions', hearing.button, gap(), copy, add)
  const picker = div('tone-picker', top, view, plot, bottom)

  function read() {
    if (frame == null) return
    cancelAnimationFrame(frame)
    frame = null
    source = imprintAt(take, time.value)
    draw((i) => source?.[i] ?? -30)
    copy.disabled = !source
    hearing.button.disabled = add.disabled = !source || !room
  }
  view.parameter = time
  view.paint = () => {
    cursor('M' + time.fraction() * 360 + ' 0V100')
    frame ??= requestAnimationFrame(() => {
      read()
      if (hearing.loop.current) hearing.refresh()
    })
  }
  editable(view, { horizontal: true, rail: view, seek: true })
  const dialog = popup(anchor, name, picker)
  const disconnect = time.watch(view.paint)
  dialog.addEventListener('close', () => {
    disconnect()
    view.cancel()
    cancelAnimationFrame(frame)
  })
  view.focus()
}
