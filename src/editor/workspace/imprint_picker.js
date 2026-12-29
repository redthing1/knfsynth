import { defs } from '../../knf/patch/catalog.js'
import { fader, number } from '../fabric/controls.js'
import { button, div, gap, icon, pressed, row, span } from '../fabric/elements.js'
import { editable } from '../fabric/input.js'
import { popup, positionPopup } from '../fabric/menu.js'
import { Parameter, ms } from '../fabric/parameter.js'
import { canvas, wavePath } from '../fabric/plot.js'
import { takePosition } from '../model/capture.js'
import { chain } from '../model/chain.js'
import { copyImprint, imprintChoice } from '../model/choices.js'
import { imprintAt, imprintEnd, partnerTime } from '../model/imprint.js'
import { toneDisplay, toneMorph } from '../modules/imprint.js'
import { audition, listening } from './audition.js'
import { clipboard, editor } from './context.js'
import { say } from './messages.js'
import { open } from './navigation.js'

// Moving the blend reuses both measurements. The waveform and the time
// field always edit the highlighted marker, even if the two cross.
function markers(take, time, morph, refresh) {
  const view = canvas('Position', 'tone-wave')
  view.trace('recording')(wavePath(take.samples, true))
  function point(index, at) {
    const line = view.trace('selection')
    const flag = view.handle('Tone ' + index, span('tone-flag', index))
    let last, source
    return {
      at,
      draw(active, paired) {
        const x = this.at / time.max
        line(active || paired ? 'M' + x * 360 + ' 0V100' : '')
        line.element.classList.toggle('other', !active)
        flag(paired ? x : -1, index === 1 ? 0.18 : 0.82)
        flag.element.classList.toggle('other', !active)
      },
      read() {
        if (this.at !== last) {
          source = imprintAt(take, this.at)
          last = this.at
        }
        return source
      }
    }
  }
  const first = point(1, time.value)
  let second,
    paired = false
  const active = () => (paired && imprintEnd(morph.value) === 'to' ? second : first)
  function paint() {
    const selected = active()
    first.draw(selected === first, paired)
    second?.draw(selected === second, paired)
    refresh()
  }
  function select() {
    time.set(active().at, true)
    paint()
  }
  view.addEventListener('pointerdown', (e) => {
    if (!paired || !e.isPrimary) return
    const { left, width, top, height } = view.getBoundingClientRect()
    const x = e.clientX - left
    const a = Math.abs(x - (width * first.at) / time.max)
    const b = Math.abs(x - (width * second.at) / time.max)
    if (Math.min(a, b) > 16) return
    const useSecond = Math.abs(a - b) < 2 ? e.clientY - top > height / 2 : b < a
    if (useSecond !== (active() === second)) morph.set(useSecond ? 100 : 0)
  })
  view.parameter = time
  view.paint = () => {
    active().at = time.value
    paint()
  }
  editable(view, { horizontal: true, rail: view, seek: true })
  time.watch(view.paint)
  morph.onValue(select)
  return {
    view,
    first,
    setPair(on) {
      paired = on
      if (on) second ??= point(2, partnerTime(take, first.at))
      select()
    },
    pair: () => (paired ? { to: second.read(), morph: morph.value } : undefined)
  }
}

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
  const morph = new Parameter({ ...defs.imprint.morph, initial: 50 })
  const blend = toneMorph(morph, fader(morph, { horizontal: true }))
  blend.hidden = true
  const { plot, draw } = toneDisplay('Tone at cursor')
  let source, pair, frame
  const room = !!target || chain.freeSlots(s.p) > 0
  const make = () => imprintChoice(s, source, target, pair)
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
        clipboard.processor = copyImprint(source, pair)
        say('Imprint copied')
      } else {
        const fx = make().commit()
        open(fx.id)
      }
      dialog.close()
      used(copy)
    } catch (error) {
      say(error.message)
    }
  }

  const cut = markers(take, time, morph, () => {
    frame ??= requestAnimationFrame(() => {
      read()
      hearing.refresh({ sustain: true })
    })
  })
  const copy = button('Copy FX', { action: () => accept(true) })
  const add = button(target ? 'Replace tone' : 'Add to shared', { action: () => accept(false) })
  const name = target ? 'Tone · ' + target.name : 'Imprint'
  const close = icon('Cancel', 'close', () => dialog.close())
  const both = pressed(button('Two tones', { action: toggle }), false)
  const top = row('tone-head', span('', name), gap(), both, number(time), close)
  const bottom = row('tone-actions', hearing.button, gap(), copy, add)
  const picker = div('tone-picker', top, cut.view, plot, blend, bottom)

  function toggle() {
    const on = blend.hidden
    pressed(both, on)
    blend.hidden = !on
    cut.setPair(on)
    if (target) {
      add.textContent = on ? 'Replace both' : 'Replace tone'
      add.setAttribute('aria-label', add.textContent)
    }
    const { left, top } = dialog.getBoundingClientRect()
    positionPopup(dialog, left, top)
  }

  function read() {
    if (frame == null) return
    cancelAnimationFrame(frame)
    frame = null
    const first = cut.first.read()
    pair = cut.pair()
    blend.select()
    source = pair && !pair.to ? null : first
    const label = pair ? (first ? 'Tone 2 · ' : 'Tone 1 · ') : ''
    plot.text(source ? '' : label + 'Silence')
    const mix = source && pair && source.map((v, i) => v + (pair.to[i] - v) * morph.fraction())
    const selected = pair && imprintEnd(morph.value) === 'to' ? pair.to : first
    draw((i) => selected?.[i] ?? -30, mix)
    copy.disabled = !source
    hearing.button.disabled = add.disabled = !source || !room
  }
  const dialog = popup(anchor, name, picker)
  dialog.addEventListener('close', () => {
    cut.view.cancel()
    cancelAnimationFrame(frame)
  })
  cut.view.focus()
}
