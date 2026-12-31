import { audioLinks, canDrive, labels, limits } from '../../knf/patch/catalog.js'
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

function originName(owner) {
  return [owner.pad, owner.part].filter(Boolean).join(' · ') || 'Shared'
}

function processorRow({ id, name, kind, owner, path, terms }) {
  const source = originName(owner)
  const origin = [source, ...path].join(' › ')
  const detail = name === labels[kind] ? origin : labels[kind] + ' · ' + origin
  return { id, name, detail, owner, terms, depth: path.length }
}

function sourceRow({ id, name, kind, owner, outputs, depth, terms }) {
  const mode = outputs.map(({ link, to }) => audioLinks[link].short + ' → ' + to).join(' · ')
  const parts = [name !== labels[kind] && labels[kind], mode, originName(owner)]
  const detail = parts.filter(Boolean).join(' · ')
  return { id, name, detail, owner, terms, depth }
}

function repeatRow({ id, name, length, targets }) {
  const size = length + (length === 1 ? ' step' : ' steps')
  return { id, name, detail: [size, ...targets].join(' · ') }
}

function rowText({ name, detail, owner = {}, terms }) {
  return [name, detail, owner.main, owner.alt, terms].join(' ').toLowerCase()
}

// filter the index before opening a patch. a personal file can carry several
// megabytes of recordings that have no bearing on which modules will fit.
function candidates(entries, eligible) {
  return entries.flatMap((entry) => {
    const rows = entry.ingredients.map(eligible)
    if (!rows.some((side) => side.length)) return []
    const keywords = rows.map((side, i) =>
      side.length ? [entry.ingredients[i].name.toLowerCase(), ...side.map(rowText)].join(' ') : ''
    )
    return [{ ...entry, rows, keywords }]
  })
}

export function drawingCandidates(entries, kind) {
  if (kind === 'repeat') return candidates(entries, ({ repeats }) => repeats.map(repeatRow))
  const same = (m) => m.kind === kind
  return candidates(entries, ({ sources, inserts }) => [
    ...sources.filter(same).map(sourceRow),
    ...inserts.filter(same).map(processorRow)
  ])
}

export function effectCandidates(entries, patch, part, reserved = 0, source) {
  const room = chain.freeSlots(patch, part) - reserved
  return candidates(entries, ({ inserts }) =>
    inserts.filter((fx) => chain.accepts(part, room, fx, source)).map(processorRow)
  )
}

export function sourceCandidates(entries, part, target, mode) {
  const room = limits.chain - part.sources.length
  const slots = chain.freeSlots(part)
  return candidates(entries, ({ sources }) =>
    sources
      .filter(
        (src) => src.size <= room && src.insertCount <= slots && (!target || canDrive(src, mode))
      )
      .map(sourceRow)
  )
}

const words = (query) => query.toLowerCase().split(/\s+/).filter(Boolean)

function score(text, terms) {
  const padded = ' ' + text + ' '
  let points = 0
  for (const term of terms) {
    if (padded.includes(' ' + term + ' ')) points += 2
    else if (text.includes(term)) points++
  }
  return points
}

export function suggestedModule(rows, query, fallback = 0) {
  const terms = words(query)
  let best = 0
  let index = fallback
  for (const [i, row] of rows.entries()) {
    const match = score(rowText(row), terms)
    if (match > best) {
      best = match
      index = i
    }
  }
  return index
}

export function suggestedSide(entry, query) {
  const [a, b] = entry.keywords
  if (b == null) return
  if (!a || !b) return a ? 0 : 1
  // A tie keeps the saved side. The order of search words shouldn't change the sound.
  const terms = words(query)
  const difference = score(b, terms) - score(a, terms)
  if (difference) return difference > 0 ? 1 : 0
}

export function suggestedStroke(owner, query) {
  if (!owner?.main) return null
  const terms = new Set(words(query))
  const named = (name) => words(name).every((term) => terms.has(term))
  if (named(owner.alt) === named(owner.main)) return null
  return named(owner.alt) ? 'B' : 'A'
}

// a word like "open" can be a stroke on every pad. only move the pad
// selection when its name or a unique stroke gives an unambiguous match.
export function suggestedHit(pads, query, fallback) {
  const terms = new Set(words(query))
  const named = (name) => words(name).every((term) => terms.has(term))
  const names = pads.filter((d) => named(d.name))
  const matches = names.length ? names : pads.filter((d) => named(d.main) || named(d.alt))
  const pad = matches.length === 1 ? matches[0] : fallback
  return { pad, stroke: suggestedStroke(pad, query) }
}

export function matching(
  entries,
  { query = '', bank = '', device = '', category = '', starred = false },
  preferences
) {
  const terms = words(query)
  const phrase = terms.join(' ')
  const rank = new Map()
  const matches = entries.filter((entry) => {
    if (bank && bank !== entry.bank) return false
    if (device && device !== entry.device) return false
    if (category && category !== entry.category) return false
    if (starred && (!entry.favorite || !preferences.starred(entry.favorite))) return false
    if (!terms.length) return true
    const details = [
      entry.title,
      entry.device,
      entry.category,
      entry.style,
      entry.style?.replaceAll('-', ''),
      entry.bank,
      entry.favorite,
      entry.filename
    ]
      .join(' ')
      .toLowerCase()
    // A fragment of the visible name is useful. Inside the patch, match
    // the start of a word so "ott" doesn't find a part called "Bottom".
    const tags = ' ' + entry.keywords.join(' ')
    if (!terms.every((term) => details.includes(term) || tags.includes(' ' + term))) return false
    const title = entry.title.toLowerCase() === phrase
    rank.set(entry, title ? 2 * terms.length + 1 : score(details + tags, terms))
    return true
  })
  if (terms.length) matches.sort((a, b) => rank.get(b) - rank.get(a))
  return matches
}

// only factory patches have musical families. imported filenames and the
// state of an open edit stay in search, without becoming extra categories.
export function folders(entries, preferences) {
  const banks = new Map()
  let favourites = 0
  for (const entry of entries) {
    if (entry.favorite && preferences.starred(entry.favorite)) favourites++
    const { bank, category, device } = entry
    const factory = bank === 'Factory'
    const key = factory ? device : bank
    if (!banks.has(key)) {
      const filter = factory ? { bank, device } : { bank }
      banks.set(key, { title: key, filter, count: 0, children: new Map() })
    }
    const group = banks.get(key)
    group.count++
    if (entry.init) continue
    const child = factory ? category : device
    group.children.set(child, (group.children.get(child) || 0) + 1)
  }

  const rows = []
  if (banks.size !== 1) rows.push({ title: 'All sounds', filter: {}, count: entries.length })
  for (const { title, filter, count, children } of banks.values()) {
    rows.push({ title, filter, count })
    const key = filter.device ? 'category' : 'device'
    for (const [name, size] of children) {
      if (size === count) continue
      rows.push({ title: name, filter: { ...filter, [key]: name }, count: size, nested: true })
    }
  }
  rows.push({ title: 'Favourites', filter: { starred: true }, count: favourites })
  return rows
}
