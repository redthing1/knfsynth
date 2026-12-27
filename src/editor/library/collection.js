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
    keywords: describe(contents(s)),
    open: () => contents(s)
  }
}

export function collection(slots, current, device) {
  const entries = []
  for (const preset of library.values()) {
    if (preset.device !== device) continue
    const slot = slots.get(preset.key)
    const edited = slot?.s.bank.some((side) => side.past.length || side.future.length)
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
    if (library.has(slot.key) || slot.s.p.device !== device) continue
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
    for (const entry of copies) {
      const label = entry.slot && !entry.favorite ? entry.category : entry.bank
      const count = (seen.get(label) || 0) + 1
      seen.set(label, count)
      entry.detail = count === 1 ? label : label + ' ' + count
    }
  }
  return entries
}

const words = (query) => query.toLowerCase().split(/\s+/).filter(Boolean)

export function suggestedSide(entry, query) {
  const [a, b] = entry.keywords
  if (!b) return
  // a title or ingredient unique to one side should land on that side.
  for (const term of words(query)) {
    if (a.includes(term) !== b.includes(term)) return a.includes(term) ? 0 : 1
  }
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
    const haystack = [entry.title, entry.category, entry.bank, entry.key, ...entry.keywords]
      .join(' ')
      .toLowerCase()
    return terms.every((term) => haystack.includes(term))
  })
}
