import { limits } from '../../knf/patch/catalog.js'
import { number } from '../fabric/controls.js'
import { div, gap, icon, pressed, row, short, span, textButton } from '../fabric/elements.js'
import { captureDrag } from '../fabric/input.js'
import { positionPopup } from '../fabric/menu.js'
import { Parameter, ms } from '../fabric/parameter.js'
import { symbol } from '../fabric/symbols.js'
import {
  allHits,
  chooseHits,
  hitCount,
  hitGrid,
  hitRule,
  hitPartner,
  shiftHits
} from '../model/hit_pattern.js'
import { audibleItem, playingPad } from '../workspace/audition.js'
import { editor, get, part, val } from '../workspace/context.js'
import { pair } from '../workspace/controls.js'
import { activePlot, live, triggerAge } from '../workspace/live.js'
import { compareItems } from '../workspace/model_comparison.js'
import { entries, pickerButton, showPicker } from '../workspace/module_picker.js'
import { strikes } from './hit_rows.js'

const columns = 8

export function hitControls(m) {
  const label = span('')
  const button = pickerButton('Pick hits', label, (anchor) => pickHits(anchor, m), 'key hit-picker')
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

function sweep(cells, draw) {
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
    stroke = { i, add: draw(1 << i) }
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
    draw(bits, stroke.add)
  }
  cells.onlostpointercapture = () => {
    stroke = null
  }
}

function followHits(cells, hand, rows, first) {
  const owner = part(hand.id)
  const wait = val(owner.amp, 'wait')
  let lit
  activePlot(cells, hand, (info) => {
    const elapsed = triggerAge(info, owner) - wait
    const hit =
      hand.kind === 'dust'
        ? Math.floor(info?.cursor?.[hand.id] ?? -1)
        : rows.findLastIndex((row) => row.at <= elapsed)
    const step = hit - first + 1
    const next = step >= 0 && cells.children[step % cells.childElementCount]
    if (lit === next) return
    if (lit) lit.classList.remove('now')
    if (next) next.classList.add('now')
    lit = next
  })
}

export function pickHits(anchor, m) {
  const s = editor.session
  const hand = get(m.triggerFrom)
  const start = hitGrid(hitRule(s, m), hitCount(s, hand))
  const rake = hand.kind === 'contact' && val(hand, 'clock')
  const rows = strikes(m, start.first - 1 + limits.contacts)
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
    const picked = changed ? { first: start.first, every, hitMask } : null
    const choice = chooseHits(s, m, picked, answer)
    const last = rows[Math.min(rows.length, start.first - 1 + every) - 1]
    if (rake || !last) return choice
    const listenMs = Math.max(1000, val(part(hand.id).amp, 'wait') + last.at + 350)
    return { ...choice, hear: () => ({ ...choice.hear(), listenMs }) }
  })
  item.trial.live = true

  if (!rake) followHits(cells, hand, rows, start.first)

  function listen() {
    if (!dialog) return
    const { trial } = item
    if (!trial.loop.playing && playingPad(s.p, part(hand.id).pad)) trial.play()
    else trial.refresh({ sustain: true })
  }

  function paint(bits) {
    mask = bits
    for (const [i, cell] of Array.from(cells.children).entries()) pressed(cell, bits & (1 << i))
    listen()
  }

  function build() {
    const n = length.value
    const buttons = Array.from({ length: n }, (_, i) => {
      const index = start.first + i
      const cell = short('Hit ' + index, String(index), (e) => {
        if (!e.detail) paint(mask ^ (1 << i))
      })
      const row = rows[index - 1]
      if (row && !rake) cell.title = [row.name, ms(row.at)].filter(Boolean).join(' · ')
      return cell
    })
    cells.style.setProperty('--columns', Math.min(n, columns))
    cells.replaceChildren(...buttons)
    if (dialog) positionPopup(dialog, dialog.offsetLeft, dialog.offsetTop)
    paint(mask)
  }
  length.onValue(build)
  build()

  sweep(cells, (bits, add = !(mask & bits)) => {
    paint(add ? mask | bits : mask & ~bits)
    return add
  })

  const tools = row(
    'preview-depth',
    'Cycle',
    number(length, { arrows: true }),
    gap(),
    icon('One hit earlier', 'left', () => paint(shiftHits(mask, length.value, -1))),
    icon('One hit later', 'right', () => paint(shiftHits(mask, length.value, 1))),
    gap(),
    textButton('All', () => paint(allHits(length.value))),
    textButton('Odd', () => paint(allHits(length.value) & (start.first % 2 ? 0x5555 : 0xaaaa))),
    textButton('Invert', () => paint(mask ^ allHits(length.value)))
  )
  const header = div('hit-picks', tools, cells)
  const other = hitPartner(s, m)
  if (other) {
    const label = other.split ? 'Other hits' : 'Same hits'
    const toggle = textButton(label + ' → ' + other.player.name, () => {
      answer = answer ? null : other
      pressed(toggle, answer)
      listen()
    })
    header.append(pressed(toggle, false))
  }
  item.hint = m.name
  entries(list, 'Pick hits', compareItems([item]))
  dialog = showPicker(anchor, 'Pick hits', header, list)
}
