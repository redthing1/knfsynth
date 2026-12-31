import { audioLinks } from '../../knf/patch/catalog.js'
import { div, row, span, pressed, textButton } from '../fabric/elements.js'
import { pasteChoice, pasteSourceChoice } from '../model/choices.js'
import { chain } from '../model/chain.js'
import { lookup, partOf } from '../model/patch.js'
import { forStroke } from '../model/selection.js'
import { copyInsert, copySource } from '../model/transfer.js'
import { audition } from '../workspace/audition.js'
import { editor, partName, strokeLabel } from '../workspace/context.js'
import { segments } from '../workspace/controls.js'
import { open } from '../workspace/navigation.js'
import {
  suggestedStroke,
  suggestedModule,
  sourceCandidates,
  effectCandidates
} from './collection.js'
import { item, list } from './controls.js'
import { details } from './ingredients.js'

export function moduleTarget(intent, receiver) {
  const s = editor.session
  if (intent === 'source') {
    const { part, target, mode } = receiver
    return {
      part,
      source: true,
      title: 'Borrow source',
      list: 'Sources',
      button: 'Add source',
      connection: (source) =>
        target
          ? source.name + ' ' + audioLinks[mode].short + ' → ' + target.name
          : source.name + ' → Mix',
      entries: (entries) => sourceCandidates(entries, part, target, mode),
      capture: (patch, source) => copySource(patch, partOf(patch, source.id), source),
      choose: (data) => pasteSourceChoice(s, part, data, target, mode)
    }
  }
  if (intent === 'fx') {
    const { owner, name, source, parallel } = receiver
    const part = s.owners.get(owner?.id)
    return {
      part,
      title: 'Borrow FX',
      list: 'Effects',
      button: 'Add FX',
      destination: name,
      entries: (entries) =>
        effectCandidates(entries, s.p, part, chain.extraSlots(owner, part, parallel), source),
      capture: copyInsert,
      choose: (data) => pasteChoice(s, owner, data, receiver)
    }
  }
}

export function borrowModule(target, close) {
  const s = editor.session
  const { part } = target
  const destination = [
    part ? partName(part) : 'Shared',
    target.destination,
    part?.pad && strokeLabel(s, s.scope || 'both')
  ]
    .filter(Boolean)
    .join(' · ')
  const items = list(target.list, true)
  const tools = row('library-tools')
  const picked = div('borrow-info')
  const mapping = span('library-map')
  const add = textButton(target.button, accept)
  const hear = audition(() => choice?.hear(), report)
  let query,
    patch,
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
      open(next.id, !!target.source)
    } catch (error) {
      report(error)
    }
  }

  function stage(data) {
    choice = data && target.choose(data)
    hear.button.disabled = add.disabled = !choice
    const info = []
    if (choice?.before) info.push(choice.before.name + ' before level')
    if (data?.sources) info.push(target.connection(data.sources[data.root]))
    if (data?.sources?.length > 1) info.push(data.sources.length + ' sources')
    if (data?.drivers) info.push('FM · ' + data.drivers.map((m) => m.name).join(', '))
    if (data?.mods.length) info.push(data.mods.length + (data.mods.length === 1 ? ' mod' : ' mods'))
    mapping.classList.remove('error')
    mapping.textContent = mapping.title = info.join(' · ')
    picked.replaceChildren(...(data ? details(data) : []))
    hear.refresh()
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
    const data = target.capture(patch, lookup(patch, rows[index].id))
    if (!data.strokeNames) return stage(data)

    const strokes = [...data.strokeNames]
    const both = part?.pad && !s.scope
    if (both) strokes.push('Both')
    const requested = suggestedStroke(rows[index].owner, query) || (both ? 'both' : s.scope)
    const scope = requested === 'both' ? 2 : requested === 'B' ? 1 : 0
    const choose = (i) => stage(i === 2 ? data : forStroke(data, i ? 'B' : 'A'))
    tools.append(segments('Source stroke', strokes, strokes[scope], (_, i) => choose(i)))
    choose(scope)
  }

  function suggest(text) {
    query = text
    const index = suggestedModule(rows, query, selected)
    if (index !== selected || suggestedStroke(rows[index]?.owner, query)) pick(index)
  }

  function select(selection) {
    const current = previous === selection?.entry && rows[selected]
    query = selection?.query || ''
    previous = selection?.entry
    patch = selection?.patch
    rows = previous?.rows[selection.side] || []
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
    else suggest(query)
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
    hear,
    dispose: hear.stop,
    enter: () => items.children[selected]?.focus()
  }
}
