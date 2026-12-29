export const canHold = (m) => m?.kind === 'macro' || m?.kind === 'lfo'
export const atStrike = (m) => canHold(m) && (m.kind === 'macro' || m.clock === 2)

// group by the written step so a strummed chord stays together when shifted.
export function noteLane(events, mode, key) {
  if (mode === 'pitch') return events.filter((e) => e.key === key)
  if (mode !== 'high' && mode !== 'low') return events
  const byStep = new Map()
  for (const e of events) {
    const other = byStep.get(e.step)
    if (!other || (mode === 'high' ? e.key > other.key : e.key < other.key)) byStep.set(e.step, e)
  }
  return [...byStep.values()]
}
