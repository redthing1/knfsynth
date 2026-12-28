import { labels } from '../../knf/patch/catalog.js'
import { chain } from '../model/chain.js'
import { library, describe } from '../model/library.js'

function contents(s) {
  const [a, b] = s.bank
  const paired = s.active || s.initial[0] !== s.initial[1] || a.past.length || b.past.length
  return { patch: a.p, other: paired ? b.p : null, second: !!s.active }
}

function sessionItem({ key, s }, current, category) {
  return {
    key: 'session-' + key,
    slot: key,
    device: s.p.device,
    title: s.p.name,
    bank: 'Session',
    category,
    current: s === current,
    pad: s.pad,
    ...describe(contents(s)),
    open: () => contents(s)
  }
}

export function collection(slots, current, device) {
  const entries = []
  for (const preset of library.values()) {
    if (device && preset.device !== device) continue
    const slot = slots.get(preset.key)
    const edited = slot?.s.hasHistory
    const active = slot && !edited
    entries.push({
      ...preset,
      slot: active ? slot.key : null,
      current: active && slot.s === current,
      open: active ? () => contents(slot.s) : preset.open
    })
    if (edited) entries.push(sessionItem(slot, current, 'Edit'))
  }

  for (const slot of slots.values()) {
    if (library.has(slot.key) || (device && slot.s.p.device !== device)) continue
    const label =
      slot.key === 'instance' ? 'Project' : slot.key.startsWith('file-') ? 'File' : 'Draft'
    entries.push(sessionItem(slot, current, label))
  }
  // distinguish two copies without adding a bank column to every row.
  const titles = new Map()
  for (const entry of entries) {
    const copies = titles.get(entry.title) ?? []
    copies.push(entry)
    titles.set(entry.title, copies)
  }
  for (const copies of titles.values()) {
    if (copies.length < 2) continue
    const seen = new Map()
    const files = new Set(copies.map((e) => e.filename).filter(Boolean))
    for (const entry of copies) {
      const filename = files.size > 1 && entry.filename?.replace(/(?:\.knf)?\.json$|\.knf$/i, '')
      const label = filename || (entry.bank === 'Session' ? entry.category : entry.bank)
      const count = (seen.get(label) || 0) + 1
      seen.set(label, count)
      entry.detail = count === 1 ? label : label + ' ' + count
    }
  }
  return entries
}

function processorRow({ id, name, kind, owner, path }) {
  const source = owner.join(' · ') || 'Shared'
  const origin = [source, ...path].join(' › ')
  const detail = name === labels[kind] ? origin : labels[kind] + ' · ' + origin
  return { id, name, detail, depth: path.length }
}

// filter the index before opening a patch. a personal file can carry several
// megabytes of recordings that have no bearing on which effects will fit.
export function processorSources(entries, patch, part) {
  const room = chain.freeSlots(patch, part)
  return entries.flatMap((entry) => {
    const inserts = entry.inserts.map((side) =>
      side.filter((fx) => chain.accepts(part, room, fx)).map(processorRow)
    )
    if (!inserts.some((side) => side.length)) return []
    const keywords = inserts.map((side) =>
      side
        .flatMap((m) => [m.name, m.detail])
        .join(' ')
        .toLowerCase()
    )
    return [{ ...entry, inserts, keywords }]
  })
}

const words = (query) => query.toLowerCase().split(/\s+/).filter(Boolean)

export function suggestedProcessor(rows, query, fallback = 0) {
  const terms = words(query)
  let best = 0
  let index = fallback
  for (const [i, { name, detail }] of rows.entries()) {
    const text = (name + ' ' + detail).toLowerCase()
    const score = terms.filter((term) => text.includes(term)).length
    if (score > best) {
      best = score
      index = i
    }
  }
  return index
}

export function suggestedSide(entry, query) {
  const [a, b] = entry.keywords
  if (b == null) return
  if (!a || !b) return a ? 0 : 1
  // a title or ingredient unique to one side should land on that side.
  for (const term of words(query)) {
    if (a.includes(term) !== b.includes(term)) return a.includes(term) ? 0 : 1
  }
}

// a word like "open" can be a stroke on every pad. only move the pad
// selection when its name or a unique stroke gives an unambiguous match.
export function suggestedHit(pads, query, fallback) {
  const terms = new Set(words(query))
  const named = (name) => words(name).every((term) => terms.has(term))
  const names = pads.filter((d) => named(d.name))
  const matches = names.length ? names : pads.filter((d) => named(d.main) || named(d.alt))
  const pad = matches.length === 1 ? matches[0] : fallback
  const stroke = named(pad.alt) === named(pad.main) ? null : named(pad.alt) ? 'B' : 'A'
  return { pad, stroke }
}

export function matching(
  entries,
  { query = '', bank = '', category = '', starred = false },
  preferences
) {
  const terms = words(query)
  return entries.filter((entry) => {
    if (bank && bank !== entry.bank) return false
    if (category && category !== entry.category) return false
    if (starred && (!entry.favorite || !preferences.starred(entry.favorite))) return false
    if (!terms.length) return true
    const haystack = [
      entry.title,
      entry.device,
      entry.category,
      entry.bank,
      entry.favorite,
      entry.filename,
      ...entry.keywords
    ]
      .join(' ')
      .toLowerCase()
    return terms.every((term) => haystack.includes(term))
  })
}
