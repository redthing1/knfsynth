import { limits } from '../../knf/patch/catalog.js'
import { number } from '../fabric/controls.js'
import { div, gap, pressed, row, short, span, textButton } from '../fabric/elements.js'
import { captureDrag } from '../fabric/input.js'
import { positionPopup } from '../fabric/menu.js'
import { Parameter } from '../fabric/parameter.js'
import { symbol } from '../fabric/symbols.js'
import { allHits, chooseHits, hitCount, hitGrid, hitRule } from '../model/hit_pattern.js'
import { audibleItem } from '../workspace/audition.js'
import { editor, get, grainTargets, val } from '../workspace/context.js'
import { pair } from '../workspace/controls.js'
import { live } from '../workspace/live.js'
import { compareItems } from '../workspace/model_comparison.js'
import { entries, pickerButton, showPicker } from '../workspace/module_picker.js'

const columns = 8

export function hitControls(m) {
  const label = span('')
  const button = pickerButton('Pick hits', label, (anchor) => pick(anchor, m), 'key hit-picker')
  button.append(symbol('down'))
  let last, count
  live(button, () => {
    const mask = val(m, 'hitMask')
    const n = val(m, 'every')
    if (mask === last && count === n) return
    last = mask
    count = n
    if (mask === 1) return label.replaceChildren('Every')
    const marks = Array.from({ length: n }, (_, i) => span(mask & (1 << i) ? 'on' : ''))
    label.replaceChildren(span('hit-summary', marks))
  })
  return [pair(m, 'first'), pair(m, 'every', button)]
}

function pick(anchor, m) {
  const s = editor.session
  const hand = get(m.triggerFrom)
  const start = hitGrid(hitRule(s, m), hitCount(s, hand))
  const length = new Parameter({
    name: 'Cycle',
    min: 1,
    max: limits.contacts,
    step: 1,
    initial: start.every
  })
  const list = div('')
  const cells = div('hit-cells')
  let mask = start.hitMask
  let answer
  let dialog
  const item = audibleItem('Use hits', () => {
    const every = length.value
    const hitMask = mask & allHits(every)
    const changed = every !== start.every || hitMask !== start.hitMask
    return chooseHits(
      s,
      m,
      changed || answer ? { first: start.first, every, hitMask } : null,
      answer
    )
  })

  function paint(bits) {
    mask = bits
    for (const [i, cell] of Array.from(cells.children).entries()) pressed(cell, bits & (1 << i))
    item.trial.refresh({ sustain: true })
  }

  function build() {
    const n = length.value
    const buttons = Array.from({ length: n }, (_, i) => {
      const index = start.first + i
      return short('Hit ' + index, String(index), (e) => {
        if (!e.detail) paint(mask ^ (1 << i))
      })
    })
    cells.style.setProperty('--columns', Math.min(n, columns))
    cells.replaceChildren(...buttons)
    if (dialog) positionPopup(dialog, dialog.offsetLeft, dialog.offsetTop)
    paint(mask)
  }
  length.onValue(build)
  build()

  let stroke
  const over = (e) => {
    const cell = document.elementFromPoint(e.clientX, e.clientY)
    return [...cells.children].indexOf(cell)
  }
  cells.onpointerdown = (e) => {
    if (e.button || !e.isPrimary) return
    const i = over(e)
    if (i < 0) return
    captureDrag(cells, e)
    stroke = { i, add: !(mask & (1 << i)) }
    paint(mask ^ (1 << i))
  }
  cells.onpointermove = (e) => {
    if (!stroke || !cells.hasPointerCapture(e.pointerId)) return
    const i = over(e)
    if (i < 0 || i === stroke.i) return
    // Fill skipped cells on a fast swipe. Crossing rows starts at the new finger position.
    const sameRow = Math.floor(i / columns) === Math.floor(stroke.i / columns)
    const bits = sameRow
      ? allHits(Math.max(i, stroke.i) + 1) ^ allHits(Math.min(i, stroke.i))
      : 1 << i
    stroke.i = i
    paint(stroke.add ? mask | bits : mask & ~bits)
  }
  cells.onlostpointercapture = () => {
    stroke = null
  }

  const tools = row(
    'preview-depth',
    'Cycle',
    number(length, { arrows: true }),
    gap(),
    textButton('All', () => paint(allHits(length.value))),
    textButton('Odd', () => paint(allHits(length.value) & (start.first % 2 ? 0x5555 : 0xaaaa))),
    textButton('Invert', () => paint(mask ^ allHits(length.value)))
  )
  const header = div('hit-picks', tools, cells)
  if (m.kind === 'take') {
    const others = grainTargets(hand).filter(
      (n) => n !== m && val(n, 'direction') === val(m, 'direction')
    )
    if (others.length === 1) {
      const other = others[0]
      const toggle = textButton('Other hits → ' + other.name, () => {
        answer = answer ? null : other
        pressed(toggle, answer)
        item.trial.refresh({ sustain: true })
      })
      header.append(pressed(toggle, false))
    }
  }
  item.hint = m.name
  entries(list, 'Pick hits', compareItems([item]))
  dialog = showPicker(anchor, 'Pick hits', header, list)
}
