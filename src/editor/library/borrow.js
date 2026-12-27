import { fixed, defs } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import {
  div,
  span,
  row,
  marker,
  pressed,
  short,
  textButton as button,
  cmd
} from '../fabric/elements.js'
import { midi } from '../fabric/parameter.js'
import { symbol } from '../fabric/symbols.js'
import { media } from '../model/material.js'
import { constituents } from '../model/patch.js'
import { copyPad, copyParts, nextKey } from '../model/transfer.js'
import { audition } from './audition.js'
import { color, editor } from '../workspace/context.js'
import { segments } from '../workspace/controls.js'
import { addPart, createPad } from '../workspace/build.js'
import { item, list, path } from './controls.js'

function strokes(d, scope) {
  if (scope === 'A') return d.main
  if (scope === 'B') return d.alt
  return d.main + ' / ' + d.alt
}

function details(data) {
  const { mods, parts, links, strokes } = data
  const elements = []
  function add(name, names, m) {
    if (!names.length) return
    const label = span('borrow-label', m && marker(color(m)), name)
    label.title = name
    const detail = names.join(' · ')
    const value = span('borrow-dest', detail)
    value.title = detail
    elements.push(label, value)
  }

  if (data.pad)
    add(
      'Parts',
      parts.map((b) => b.name)
    )
  add(
    'Samples',
    media.recordings({ parts, local: strokes }).map((r) => r.name)
  )
  const targets = new Map()
  for (const part of parts) for (const m of constituents(part)) targets.set(m.id, [part, m])
  for (const m of [...mods, ...fixed]) {
    const destinations = []
    const repeated = parts.filter((b) => b.rule === m.id)
    if (repeated.length) destinations.push('Repeat ' + repeated.map((b) => b.name).join(' + '))
    for (const link of links) {
      if (link.from !== m.id && link.via !== m.id) continue
      const [part, node] = targets.get(link.to)
      const field = defs[node.kind][link.key].name
      const prefix = link.via === m.id ? 'Scale ' : ''
      destinations.push(prefix + part.name + ' / ' + node.name + ' / ' + field)
    }
    if (m.kind !== 'input' || destinations.length)
      add(m.name, destinations.length ? destinations : ['Parked'], m)
  }
  return elements
}

export function borrow(wholePad, close) {
  const s = editor.session
  const items = list(wholePad ? 'Pads' : 'Parts', wholePad)
  const tools = row('library-tools')
  const picked = div('borrow-info')
  const mapping = span('library-map')
  const add = button('Add', accept)
  const selected = new Set()
  let patch, pad, data, stroke
  let choices = []
  const hear = audition(() => data, report)

  function report(error) {
    mapping.textContent = error.message
    mapping.title = error.message
    mapping.classList.add('error')
  }

  function accept() {
    if (!data || add.disabled) return
    try {
      hear.stop()
      if (wholePad) createPad(null, data)
      else addPart(null, data)
      close()
    } catch (error) {
      report(error)
    }
  }

  function summary() {
    hear.stop()
    for (const [i, b] of Array.from(items.children).entries()) pressed(b, selected.has(choices[i]))
    const parts = choices.filter((b) => selected.has(b))
    data = wholePad ? copyPad(patch, pad) : parts.length ? copyParts(patch, parts, stroke) : null
    const n = data?.parts.length || 0
    hear.button.disabled = add.disabled = !n
    add.textContent = wholePad ? 'Add pad' : n > 1 ? 'Add ' + n + ' parts' : 'Add part'
    add.setAttribute('aria-label', add.textContent)
    mapping.classList.remove('error')
    if (wholePad)
      mapping.textContent =
        midi(nextKey(s.p, pad.key)) +
        ' · ' +
        strokes(pad) +
        (pad.choke ? ' · Choke ' + pad.choke : '')
    else if (pad) mapping.textContent = strokes(pad, stroke) + ' → ' + strokes(s.padData, s.scope)
    else
      mapping.textContent = data?.links.length
        ? data.links.length + (data.links.length === 1 ? ' route' : ' routes')
        : ''
    mapping.title = mapping.textContent
    picked.replaceChildren(...(data ? details(data) : []))
  }

  function draw() {
    const fields = []
    if (pad && !wholePad) {
      const chooser = menu(
        'Source pad',
        patch.pads.map((d) => cmd(d.name, () => choosePad(d))),
        span('library-name', pad.name)
      )
      chooser.append(symbol('down'))
      fields.push(chooser)
      if (s.scope)
        fields.push(
          segments(
            'Source stroke',
            [pad.main, pad.alt],
            stroke === 'A' ? pad.main : pad.alt,
            (_, i) => {
              stroke = i ? 'B' : 'A'
              summary()
            }
          )
        )
    }

    choices = wholePad ? patch.pads : patch.parts.filter((b) => b.pad === (pad?.id || ''))
    selected.clear()
    if (wholePad) selected.add(pad)
    else if (choices.length === 1) selected.add(choices[0])
    else
      fields.push(
        short('Select all parts or clear', 'All', () => {
          if (selected.size === choices.length) selected.clear()
          else for (const b of choices) selected.add(b)
          summary()
        })
      )
    tools.replaceChildren(...fields)

    const buttons = choices.map((b) => {
      if (wholePad)
        return item(
          b.name,
          b.main + ' / ' + b.alt,
          () => {
            pad = b
            selected.clear()
            selected.add(b)
            summary()
          },
          true
        )
      return item(
        b.name,
        path(b),
        () => {
          if (selected.has(b)) selected.delete(b)
          else selected.add(b)
          summary()
        },
        true
      )
    })
    for (const b of buttons) b.tabIndex = -1
    buttons[wholePad ? choices.indexOf(pad) : 0].tabIndex = 0
    items.replaceChildren(...buttons)
    items.scrollTop = 0
    summary()
  }

  function choosePad(d) {
    pad = d
    stroke = s.scope || 'both'
    draw()
  }

  function select(choice) {
    if (!choice) {
      hear.stop()
      data = null
      tools.replaceChildren()
      items.replaceChildren()
      picked.replaceChildren()
      hear.button.disabled = add.disabled = true
      mapping.textContent = mapping.title = ''
      return
    }
    patch = choice.patch
    choosePad(patch.pads.find((d) => d.id === choice.entry.pad) || patch.pads[0])
  }

  return {
    tools,
    body: [items, picked],
    status: mapping,
    secondary: [hear.button],
    accept: add,
    select,
    dispose: hear.stop,
    enter: () => items.querySelector('[tabindex="0"]')?.focus()
  }
}
