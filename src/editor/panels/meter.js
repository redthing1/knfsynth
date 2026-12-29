import { limits } from '../../knf/patch/catalog.js'
import { div, el, gap, icon, pressed, row, short, span, textButton } from '../fabric/elements.js'
import { popup } from '../fabric/menu.js'
import { doublePattern } from '../model/compose.js'
import { same } from '../model/changes.js'
import {
  bar,
  beats,
  signature,
  meterName,
  meterOf,
  cycleSteps,
  toggleGroup,
  setMeter
} from '../model/meter.js'
import { copy } from '../model/patch.js'

const title = 'Time signature and length'

function counter(label, change) {
  const input = el('input', '')
  input.setAttribute('aria-label', label)
  input.type = 'number'
  input.inputMode = 'numeric'
  input.min = 1
  input.oninput = () => {
    if (input.validity.valid && input.value) change(input.valueAsNumber)
  }
  const less = icon('Decrease ' + label, 'minus', () => change(value - 1))
  const more = icon('Increase ' + label, 'plus', () => change(value + 1))
  let value
  input.onblur = () => (input.value = value)
  return {
    node: row('meter-counter', less, input, more),
    update(n, max) {
      value = n
      if (input.valueAsNumber !== n) input.value = n
      input.max = max
      less.disabled = n <= 1
      more.disabled = n >= max
    }
  }
}

function edit(anchor, session) {
  const seq = session.p.seq
  const initial = meterOf(seq)
  const bars = copy(initial)
  let index = 0,
    repeats = seq.steps / cycleSteps(bars)
  const tabs = row('meter-tabs')
  const units = row('meter-choices')
  const presets = row('meter-choices')
  const groups = row('meter-groups')
  const sum = span('meter-sum')
  const cycles = span('')
  const total = span('meter-total')
  const warning = span('meter-warning')
  const apply = textButton('Apply')
  const duplicate = short('Duplicate pattern', 'Duplicate', () => commit(true))
  const top = counter('beats', (n) => replace(n, bars[index].unit))
  const times = counter('repeats', (n) => {
    repeats = n
    refresh()
  })
  const append = icon('Add bar', 'plus', () => {
    bars.push(copy(bars[index]))
    index = bars.length - 1
    refresh()
  })
  const remove = icon('Remove bar', 'trash', () => {
    bars.splice(index, 1)
    index = Math.min(index, bars.length - 1)
    refresh()
  })
  const form = el(
    'form',
    'meter-editor',
    row('meter-line', tabs, append, gap(), remove),
    presets,
    row('meter-line', top.node, span('quiet', '/'), units),
    row('meter-group-title', 'Grouping', gap(), sum),
    groups,
    row('meter-line', cycles, times.node, gap(), warning, total),
    row(
      'meter-actions',
      duplicate,
      gap(),
      textButton('Cancel', () => dialog.close()),
      apply
    )
  )
  form.onsubmit = (e) => {
    e.preventDefault()
    commit(false)
  }
  apply.type = 'submit'
  refresh()
  const dialog = popup(anchor, title, form)

  function replace(n, unit) {
    bars[index] = bar(n, unit)
    refresh()
  }

  function commit(twice) {
    if (apply.disabled || !form.reportValidity()) return
    dialog.close()
    if (!twice && seq.steps === cycleSteps(bars) * repeats && same(initial, bars)) return
    session.arrange(twice ? 'Duplicate pattern' : 'Change meter', (p) => {
      setMeter(p.seq, bars, repeats)
      if (twice) doublePattern(p)
    })
  }

  function refresh() {
    const current = bars[index]
    const n = beats(current)
    const length = cycleSteps(bars)
    const max = Math.floor(limits.patternSteps / length)
    repeats = Math.min(repeats, Math.max(1, max))
    const steps = length * repeats
    const lost = seq.events.filter((e) => e.step >= steps).length
    tabs.replaceChildren(
      ...bars.map((item, i) =>
        pressed(
          short('Bar ' + (i + 1), signature(item), () => {
            index = i
            refresh()
          }),
          i === index
        )
      )
    )
    tabs.children[index].scrollIntoView({ block: 'nearest', inline: 'nearest' })
    append.disabled = length + cycleSteps([current]) > limits.patternSteps
    remove.hidden = bars.length === 1
    top.update(n, limits.patternSteps)
    units.replaceChildren(
      ...[2, 4, 8, 16].map((u) =>
        pressed(
          short('Beat unit ' + u, u, () => replace(n, u)),
          u === current.unit
        )
      )
    )
    presets.replaceChildren(
      ...[
        [4, 4],
        [3, 4],
        [5, 4],
        [6, 8],
        [7, 8],
        [9, 8]
      ].map(([a, b]) =>
        pressed(
          textButton(a + '/' + b, () => replace(a, b)),
          a === n && b === current.unit
        )
      )
    )
    sum.textContent = current.groups.join(' + ')
    let at = 0
    groups.replaceChildren(
      ...current.groups.flatMap((size) =>
        Array.from({ length: size }, (_, j) => {
          const i = at++
          const button = short('Start group at ' + (i + 1), i + 1, () => {
            toggleGroup(current, i)
            refresh()
            groups.children[i].focus({ preventScroll: true })
          })
          if (!i) button.disabled = true
          return pressed(button, !j)
        })
      )
    )
    cycles.textContent = bars.length === 1 ? 'Bars' : 'Cycles'
    times.update(repeats, Math.max(1, max))
    total.textContent = steps + (steps === 1 ? ' step' : ' steps')
    apply.disabled = !max
    warning.textContent = !max
      ? limits.patternSteps + ' max'
      : lost
        ? 'Cuts ' + lost + (lost === 1 ? ' hit' : ' hits')
        : ''
    duplicate.hidden =
      !seq.events.length ||
      steps * 2 > limits.patternSteps ||
      (seq.events.length - lost) * 2 > limits.events
  }
}

export function meterButton(session) {
  const { seq } = session.p
  const name = span(
    '',
    meterName(seq),
    span('meter-steps', ' · ' + seq.steps + (seq.steps === 1 ? ' step' : ' steps'))
  )
  const button = short(title, name, () => edit(button, session))
  button.setAttribute('aria-haspopup', 'dialog')
  return button
}
