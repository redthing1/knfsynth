import { stackVoices } from '../../../knf/patch/catalog.js'
import { div, row, span, short, icon, pressed } from '../../fabric/elements.js'
import { fmt } from '../../fabric/parameter.js'
import { stackOrder, stackField, stackRows, inStack } from '../../model/stack.js'
import { param, val, stackSelection } from '../../workspace/context.js'
import { fader, number } from '../../workspace/controls.js'
import { listenAcross } from '../../workspace/listen_path.js'
import { tap, followSelection } from '../../workspace/listening.js'
import { live, refresh } from '../../workspace/live.js'
import { voiceMix } from './mix.js'

function member(m, voice, axis, select) {
  const key = voice[axis]
  function slider() {
    const caption = live(span('voice-pitch'), (label) => {
      const value = voice.tune ? val(m, voice.tune) : null
      const text = value == null ? 'Root' : (value > 0 ? '+' : '') + fmt(value, 2)
      if (label.textContent === text) return
      label.textContent = text
      label.dataset.rounded = value == null ? 'R' : String(Math.round(value))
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
  const add = short('Add a pair to ' + m.name, '+ Pair', () => count.set(3))
  const lines = div('stack-lines')
  const mix = voiceMix(m, select)
  const scale = div('display stack-tuning', lines, mix, add)
  const phones = tap(m, 'member')
  const label = span('pair-name')
  const back = icon('Previous voice', 'prev', () => step(-1))
  const next = icon('Next voice', 'next', () => step(1))
  const header = row('pair stack-interval', phones, label, back, next)
  const cells = new Map()
  let order, selected, axis

  function step(direction) {
    const i = order.indexOf(selected)
    if (i >= 0) select(order[(i + direction + order.length) % order.length])
  }

  phones.title += ' · ← → voices'
  phones.addEventListener('click', () => phones.focus({ preventScroll: true }))
  phones.addEventListener('keydown', (e) => {
    if (e.altKey || e.metaKey || e.ctrlKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    step(e.key === 'ArrowRight' ? 1 : -1)
  })

  const rows = Object.entries(stackRows).map(([id, title]) => {
    const hint = id === 'lean' ? 'Pan ↔ · Level ↕' : 'Edit ' + title
    const button = short(hint, title, () => display(id))
    const value = div('stack-number')
    const field = row('pair stack-field', button, value)
    value.addEventListener('pointerdown', () => display(id))
    value.addEventListener('focusin', () => display(id))
    return { id, button, field, value }
  })

  function display(id) {
    const changed = axis !== id
    axis = id
    lines.hidden = !order.length || id === 'lean'
    mix.hidden = !order.length || id !== 'lean'
    if (!mix.hidden) mix.reactive()
    stackSelection(m).row = id
    for (const entry of rows) pressed(entry.button, entry.id === id)
    if (lines.hidden || (!changed && lines.children.length === order.length)) return
    const columns = order.map((voice) => {
      const key = voice[id]
      if (!cells.has(key)) {
        const cell = member(m, voice, id, select)
        listenAcross(cell, m, 'member', { value: voice, current: () => selected, select })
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

  // following a route can lead to a voice outside the current count.
  // leave its controls available and let the player bring it back.
  function restore(voice) {
    let n = count.value
    while (n < count.max && !inStack(n, voice.slot)) ++n
    return short('Enable ' + voice.name + ' · ' + n + ' voices', '+ ×' + n, () => count.set(n))
  }

  function select(voice) {
    if (!voice || voice === selected) return
    if (selected) cells.get(selected[axis])?.classList.remove('chosen')
    selected = voice
    mix.select(voice)
    cells.get(voice[axis])?.classList.add('chosen')
    stackSelection(m).i = voice.slot
    const parked = !order.includes(voice)
    phones.hidden = back.hidden = next.hidden = parked
    label.replaceChildren(voice.name, parked ? restore(voice) : '')
    for (const { id, value } of rows) {
      const key = voice[id]
      value.replaceChildren(key ? number(m, key) : span('stack-fixed', 'Root'))
    }
    followSelection(m, 'member')
    refresh()
  }

  const controls = [header, ...rows.map((r) => r.field)]
  function show(key, entering = false) {
    const members = stackOrder(count.value)
    if (order === members && !entering) return
    order = members
    const pointed = stackField(key)
    const state = stackSelection(m)
    if (selected) cells.get(selected[axis])?.classList.remove('chosen')
    selected = undefined
    display(pointed?.row ?? state.row ?? 'tune')
    const current = stackVoices[state.i]
    select(pointed?.voice ?? (order.includes(current) ? current : order.length && stackVoices[1]))
    add.hidden = !!order.length
    for (const control of controls) control.hidden = !selected
  }

  live(scale, () => {
    if (!scale.hidden) show()
  })
  return { scale, controls, show: (key) => show(key, true) }
}
