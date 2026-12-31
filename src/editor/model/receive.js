import { liveSources } from '../../knf/patch/catalog.js'

// A downstream part or any pad that contains it would feed this source
// back into itself. Include parked models so switching back stays safe.
export function receiveInputs(parts, owner, inputs = parts) {
  const blocked = new Set()
  const block = (b) => {
    blocked.add(b.id)
    if (b.pad) blocked.add(b.pad)
  }
  block(owner)
  for (const id of blocked) {
    for (const b of parts) {
      if (
        b.sources.some((s) =>
          liveSources.some((kind) => (s.kind === kind ? s : s.variants?.[kind])?.listen === id)
        )
      )
        block(b)
    }
  }
  return inputs.filter((b) => b.kind !== 'main' && !blocked.has(b.id))
}
