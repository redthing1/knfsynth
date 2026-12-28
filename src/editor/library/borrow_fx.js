import { div, row, span, pressed, textButton } from '../fabric/elements.js'
import { pasteChoice } from '../model/choices.js'
import { lookup } from '../model/patch.js'
import { forStroke } from '../model/selection.js'
import { copyInsert } from '../model/transfer.js'
import { audition } from '../workspace/audition.js'
import { editor, partName, strokeLabel } from '../workspace/context.js'
import { segments } from '../workspace/controls.js'
import { open } from '../workspace/navigation.js'
import { suggestedProcessor } from './collection.js'
import { item, list } from './controls.js'
import { details } from './ingredients.js'

export function borrowFX(receiver, close) {
  const s = editor.session
  const part = s.owners.get(receiver?.id)
  const destination = [
    part ? partName(part) : 'Shared',
    receiver?.kind === 'lane' && receiver.name,
    part?.pad && strokeLabel(s, s.scope || 'both')
  ]
    .filter(Boolean)
    .join(' · ')
  const items = list('Effects', true)
  const tools = row('library-tools')
  const picked = div('borrow-info')
  const mapping = span('library-map')
  const add = textButton('Add FX', accept)
  const hear = audition(() => choice?.hear(), report)
  let patch,
    previous,
    choice,
    selected,
    rows = []

  function report(error) {
    mapping.textContent = mapping.title = error.message
    mapping.classList.add('error')
  }

  function accept() {
    if (!choice || add.disabled) return
    try {
      hear.stop()
      const next = choice.commit()
      close()
      open(next.id)
    } catch (error) {
      report(error)
    }
  }

  function stage(data) {
    hear.stop()
    choice = data && pasteChoice(s, receiver, data)
    hear.button.disabled = add.disabled = !choice
    const info = []
    if (choice?.before) info.push(choice.before.name + ' before level')
    if (data?.mods.length) info.push(data.mods.length + (data.mods.length === 1 ? ' mod' : ' mods'))
    mapping.classList.remove('error')
    mapping.textContent = mapping.title = info.join(' · ')
    picked.replaceChildren(...(data ? details(data) : []))
  }

  function pick(index) {
    selected = index
    for (const [i, b] of Array.from(items.children).entries()) {
      pressed(b, i === index)
      b.tabIndex = i === index ? 0 : -1
    }
    items.children[index]?.scrollIntoView({ block: 'nearest' })
    tools.replaceChildren()
    if (!rows[index]) return stage(null)
    const data = copyInsert(patch, lookup(patch, rows[index].id))
    if (!data.strokeNames) return stage(data)

    const strokes = [...data.strokeNames]
    const both = part?.pad && !s.scope
    if (both) strokes.push('Both')
    const scope = both ? 2 : s.scope === 'B' ? 1 : 0
    const choose = (i) => stage(i === 2 ? data : forStroke(data, i ? 'B' : 'A'))
    tools.append(segments('Source stroke', strokes, strokes[scope], (_, i) => choose(i)))
    choose(scope)
  }

  function suggest(query) {
    const index = suggestedProcessor(rows, query, selected)
    if (index !== selected) pick(index)
  }

  function select(selection) {
    const current = previous === selection?.entry && rows[selected]
    previous = selection?.entry
    patch = selection?.patch
    rows = previous?.inserts[selection.side] || []
    selected = undefined
    items.replaceChildren(
      ...rows.map(({ name, detail, depth }, i) => {
        const b = item(name, detail, () => pick(i), true)
        if (depth) b.style.setProperty('--nest', Math.min(depth, 4) * 9 + 'px')
        b.setAttribute('aria-label', b.title)
        return b
      })
    )
    items.scrollTop = 0
    const index = current ? rows.findIndex((row) => row.id === current.id) : -1
    if (index >= 0) pick(index)
    else suggest(selection?.query || '')
  }
  return {
    destination: 'Into ' + destination,
    tools,
    body: [items, picked],
    status: mapping,
    secondary: [hear.button],
    accept: add,
    select,
    suggest,
    dispose: hear.stop,
    enter: () => items.children[selected]?.focus()
  }
}
