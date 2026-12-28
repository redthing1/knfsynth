import { menu } from '../fabric/controls.js'
import { div, span, row, pressed, short, textButton as button, cmd } from '../fabric/elements.js'
import { midi } from '../fabric/parameter.js'
import { symbol } from '../fabric/symbols.js'
import { choke } from '../model/choke.js'
import { copyPad, copyParts, nextKey } from '../model/transfer.js'
import { audition } from '../workspace/audition.js'
import { editor } from '../workspace/context.js'
import { segments } from '../workspace/controls.js'
import { addPart, createPad } from '../workspace/build.js'
import { item, list } from './controls.js'
import { details, path } from './ingredients.js'
import { suggestedHit } from './collection.js'

function strokes(d, scope) {
  if (scope === 'A') return d.main
  if (scope === 'B') return d.alt
  return d.main + ' / ' + d.alt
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
  const hear = audition(() => data && s.audition(data), report)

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
    for (const [i, b] of Array.from(items.children).entries()) {
      const part = choices[i]
      pressed(b, selected.has(part))
      if (wholePad) continue
      const detail = path(patch, part, pad, stroke)
      b.querySelector('.library-detail').textContent = detail
      b.title = part.name + ' · ' + detail
    }
    const parts = choices.filter((b) => selected.has(b))
    data = wholePad ? copyPad(patch, pad) : parts.length ? copyParts(patch, parts, stroke) : null
    const n = data?.parts.length || 0
    hear.button.disabled = add.disabled = !n
    add.textContent = wholePad ? 'Add pad' : n > 1 ? 'Add ' + n + ' parts' : 'Add part'
    add.setAttribute('aria-label', add.textContent)
    mapping.classList.remove('error')
    if (wholePad)
      mapping.textContent = midi(nextKey(s.p, pad.key)) + ' · ' + strokes(pad) + choke.suffix(pad)
    else if (pad || s.kit) {
      const from = pad ? strokes(pad, stroke) : 'Keys'
      const to = s.kit ? strokes(s.padData, s.scope) + ' · ' + midi(s.padData.note) : 'Keys'
      mapping.textContent = from + ' → ' + to
    } else
      mapping.textContent = data?.links.length
        ? data.links.length + (data.links.length === 1 ? ' route' : ' routes')
        : ''
    mapping.title = mapping.textContent
    picked.replaceChildren(...(data ? details(data) : []))
    hear.refresh()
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
      const options = [pad.main, pad.alt]
      if (s.kit && !s.scope) options.push('Both')
      const scopes = ['A', 'B', 'both']
      fields.push(
        segments('Source stroke', options, options[scopes.indexOf(stroke)], (_, i) => {
          stroke = scopes[i]
          summary()
        })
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
        '',
        () => {
          if (choices.length === 1) return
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

  function choosePad(d, scoped) {
    pad = d
    stroke = scoped || (d && !s.kit ? 'A' : s.scope || 'both')
    draw()
  }

  function suggest(query, initial) {
    if (!patch.pads.length) return
    const hint = suggestedHit(patch.pads, query, initial || pad)
    const scope = wholePad ? null : hint.stroke
    if (initial || pad !== hint.pad || (scope && stroke !== scope)) choosePad(hint.pad, scope)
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
    if (patch.pads.length)
      suggest(choice.query, patch.pads.find((d) => d.id === choice.entry.pad) || patch.pads[0])
    else choosePad(null)
  }

  return {
    tools,
    body: [items, picked],
    status: mapping,
    secondary: [hear.button],
    accept: add,
    select,
    suggest,
    hear: wholePad ? hear : null,
    dispose: hear.stop,
    enter: () => items.querySelector('[tabindex="0"]')?.focus()
  }
}
