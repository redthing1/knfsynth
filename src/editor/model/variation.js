// The player assigns a position once per note for each order and length.
// The rows share the position even after their values become independent.
export function variationRows(p, source) {
  return p.mods.filter(
    (m) => m.kind === 'variation' && m.order === source.order && m.slots === source.slots
  )
}

export function voiceLinks(s, source) {
  const rows = new Set(variationRows(s.p, source).map((m) => m.id))
  return s.p.links.filter((link) => {
    if (!rows.has(link.from)) return false
    const pad = s.padFor(link)
    return !pad || pad.id === s.pad
  })
}
