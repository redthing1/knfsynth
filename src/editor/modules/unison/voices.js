import { stackVoices } from '../../../knf/patch/catalog.js'
import { div, row, span, short, pressed } from '../../fabric/elements.js'
import { fmt } from '../../fabric/parameter.js'
import { stackOrder, stackField, stackRows } from '../../model/stack.js'
import { param, val, stackSelection } from '../../workspace/context.js'
import { fader, number } from '../../workspace/controls.js'
import { listenAcross } from '../../workspace/listen_path.js'
import { live, refresh } from '../../workspace/live.js'
import { voiceMix } from './mix.js'
import { choose } from './selection.js'

function member(m, voice, axis, select) {
  const key = voice[axis]
  function slider() {
    const caption = live(span('voice-pitch'), (label) => {
      const value = val(m, key)
      const text = axis === 'level' ? fmt(value, 0) + '%' : (value > 0 ? '+' : '') + fmt(value, 2)
      if (label.textContent === text) return
      label.textContent = text
      label.dataset.rounded = String(Math.round(value))
    })
    return fader(m, key, { caption, relative: true })
  }
  const control = key
    ? slider()
    : short(
        'Root · Follows the oscillator pitch',
        span('', 'Root'),
        () => select(voice),
        'stack-root'
      )
  control.addEventListener('pointerdown', () => select(voice))
  control.addEventListener('focusin', () => select(voice))
  return control
}

export function stackEditor(m) {
  const count = param(m, 'unison')
  const solo = span('stack-solo', 'Root')
  const lines = div('stack-lines')
  const mix = voiceMix(m, select)
  const scale = div('display stack-tuning', lines, mix, solo)
  const cells = new Map()
  let order, selected, axis

  const rows = Object.entries(stackRows).map(([id, title]) => {
    const button = short('Edit ' + title, title, () => display(id))
    const value = div('stack-number')
    const field = row('pair stack-field', button, value)
    function reveal() {
      if (axis !== 'mix' || id === 'tune') display(id)
    }
    value.addEventListener('pointerdown', reveal)
    value.addEventListener('focusin', reveal)
    return { id, button, field, value }
  })

  const mixer = short(
    'Place a voice in the stereo field',
    'Pan ↔    Level ↕',
    () => display('mix'),
    'key voice-mixer'
  )
  function display(id) {
    const changed = axis !== id
    axis = id
    lines.hidden = !order.length || id === 'mix'
    mix.hidden = !order.length || id !== 'mix'
    pressed(mixer, id === 'mix')
    if (!mix.hidden) mix.reactive()
    stackSelection(m).row = id
    for (const entry of rows) pressed(entry.button, entry.id === id)
    if (lines.hidden || (!changed && lines.children.length === order.length)) return
    const columns = order.map((voice) => {
      const key = voice[id]
      if (!cells.has(key)) {
        const cell = member(m, voice, id, select)
        listenAcross(cell, m, 'member', {
          value: voice,
          current: () => selected,
          select,
          order: () => order
        })
        cells.set(key, cell)
      }
      const cell = cells.get(key)
      cell.classList.toggle('chosen', selected === voice)
      return cell
    })
    lines.dataset.row = id
    lines.replaceChildren(...columns)
    refresh()
  }

  function select(voice) {
    if (!voice || voice === selected) return
    if (selected && axis !== 'mix') cells.get(selected[axis])?.classList.remove('chosen')
    selected = voice
    mix.select(voice)
    if (axis !== 'mix') cells.get(voice[axis])?.classList.add('chosen')
    choose(m, voice.slot)
    for (const { id, value } of rows) {
      const key = voice[id]
      value.replaceChildren(key ? number(m, key) : span('stack-fixed', 'Root'))
    }
    refresh()
  }

  const controls = [...rows.map((r) => r.field), mixer]
  function show(key, entering = false) {
    const members = stackOrder(count.value)
    if (order === members && !entering) {
      if (order.length) select(stackVoices[stackSelection(m).i])
      return
    }
    order = members
    const pointed = stackField(key)
    const state = stackSelection(m)
    if (selected && axis !== 'mix') cells.get(selected[axis])?.classList.remove('chosen')
    selected = undefined
    display(pointed?.row ?? state.row ?? 'tune')
    const current = stackVoices[state.i]
    select(pointed?.voice ?? (order.length && current))
    solo.hidden = !!selected
    for (const control of controls) control.hidden = !selected
  }

  live(scale, () => {
    if (!scale.hidden) show()
  })
  return { scale, controls, show: (key) => show(key, true) }
}
