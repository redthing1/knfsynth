import { stackTunes } from '../../knf/patch/catalog.js'
import { div, row, span, short } from '../fabric/elements.js'
import { fmt } from '../fabric/parameter.js'
import { stackOrder, inStack } from '../model/stack.js'
import { param, val, stackSelection } from '../workspace/context.js'
import { fader, pair, number } from '../workspace/controls.js'
import { listenAcross } from '../workspace/listen_path.js'
import { tap, followSelection } from '../workspace/listening.js'
import { live, refresh } from '../workspace/live.js'

function member(m, key, select) {
  function interval() {
    const pitch = live(span('voice-pitch'), (label) => {
      const value = val(m, key)
      const text = (value > 0 ? '+' : '') + fmt(value, 2)
      if (label.textContent === text) return
      label.textContent = text
      label.dataset.rounded = String(Math.round(value))
    })
    return fader(m, key, { caption: pitch, relative: true })
  }
  const control = key
    ? interval()
    : short(
        'Root · Follows the oscillator pitch',
        span('', 'Root'),
        () => select(null),
        'stack-root'
      )
  control.addEventListener('pointerdown', () => select(key))
  control.addEventListener('focusin', () => select(key))
  return control
}

export function stackTuning(m) {
  const phones = tap(m, 'member')
  const count = param(m, 'unison')
  const add = short('Add a pair to ' + m.name, '+ Pair', () => count.set(3))
  const lines = div('stack-lines')
  const scale = div('display stack-tuning', lines, add)
  const label = span('pair-name')
  const field = row('pair stack-interval', phones, label)
  const controls = [field, pair(m, 'pitch', 'All', true), pair(m, 'ratio'), pair(m, 'cents')]
  const cells = new Map()
  let order, selected, value

  phones.title += ' · ← → voices'
  // some hosts leave keyboard focus on the last pitch control after a click.
  phones.addEventListener('click', () => phones.focus({ preventScroll: true }))
  phones.addEventListener('keydown', (e) => {
    if (e.altKey || e.metaKey || e.ctrlKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    const step = e.key === 'ArrowRight' ? 1 : -1
    const i = order.indexOf(selected)
    select(order[(i + step + order.length) % order.length])
  })

  // following an assignment can point outside the current stack.
  // keep the original value editable without silently adding voices.
  function restore(key) {
    let n = count.value
    while (n < count.max && !stackOrder(n).includes(key)) ++n
    const name = param(m, key).name
    return short('Enable ' + name + ' · ' + n + ' voices', '+ ×' + n, () => count.set(n))
  }

  function select(key) {
    if (key === selected) return
    cells.get(selected)?.classList.remove('chosen')
    selected = key
    cells.get(key)?.classList.add('chosen')
    stackSelection(m).i = stackTunes.indexOf(key) + 1
    phones.hidden = !order.includes(key)
    label.replaceChildren(phones.hidden ? restore(key) : key ? param(m, key).name : 'Root')
    value?.remove()
    value = key && number(m, key)
    if (value) field.append(value)
    followSelection(m, 'member')
    refresh()
  }

  function show(key, entering = false) {
    const next = stackOrder(count.value)
    if (order !== next) {
      order = next
      const columns = order.map((k) => {
        if (!cells.has(k)) {
          const cell = member(m, k, select)
          listenAcross(cell, m, 'member', { at: () => k, current: () => selected, select })
          cells.set(k, cell)
        }
        return cells.get(k)
      })
      lines.replaceChildren(...columns)
      lines.hidden = count.value === 1
      add.hidden = !lines.hidden
    } else if (!entering) return

    cells.get(selected)?.classList.remove('chosen')
    selected = undefined
    // An explicit assignment may be parked. An ordinary selection follows audible voices.
    if (key !== undefined) select(key)
    else if (!lines.hidden) {
      const { i } = stackSelection(m)
      select(inStack(count.value, i) ? (stackTunes[i - 1] ?? null) : stackTunes[0])
    }
    field.hidden = selected === undefined
  }
  live(scale, () => {
    if (!scale.hidden) show()
  })
  return {
    scale,
    controls,
    show: (key) => show(key, true)
  }
}
