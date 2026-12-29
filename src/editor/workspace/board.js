function deskSlots({ focus, kept, slots }, candidates, visible, extra = 0) {
  // pins can scroll. always make room to bring in one more editor.
  const limit = Math.max(Math.max(4, visible) - extra, kept.length + 1)
  const order = [...new Set([...kept, ...candidates, focus])]
  const wanted = new Set([focus])
  for (const id of order) {
    if (wanted.size === limit) break
    wanted.add(id)
  }

  // reserve surviving positions only inside the new grid. fill gaps in
  // signal order, even if the old selection was far off screen.
  const next = Array.from({ length: wanted.size }, (_, i) => {
    if (wanted.delete(slots[i])) return slots[i]
  })
  const remaining = order.filter((id) => wanted.has(id))
  let index = 0
  return next.map((id) => id ?? remaining[index++])
}

// proximity decides which panels fit. arrange the open chain in signal
// order without displacing pins or editors belonging to other parts.
function placeChain(slots, signal, pinned) {
  const visible = new Set(slots)
  for (const id of pinned) visible.delete(id)
  const order = [...new Set(signal)].filter((id) => visible.has(id))
  const moving = new Set(order)
  let i = 0
  return slots.map((id) => (moving.has(id) ? order[i++] : id))
}

// keep the two halves of a sound together when there is still space.
function deskOrder(nodes) {
  const byInput = new Map()
  for (const fx of nodes) {
    if (!fx.driver) continue
    if (!byInput.has(fx.driver)) byInput.set(fx.driver, [])
    byInput.get(fx.driver).push(fx)
  }
  if (!byInput.size) return nodes
  const order = new Set()
  for (const m of nodes) {
    order.add(m)
    if (m.modFx) for (const fx of m.modFx) order.add(fx)
    if (byInput.has(m.id)) for (const fx of byInput.get(m.id)) order.add(fx)
  }
  return [...order]
}

function deskSpace(parent) {
  const w = parent.clientWidth,
    h = parent.clientHeight
  return {
    cols: w < 715 ? 1 : w < 1220 ? 2 : Math.max(3, Math.floor(w / 410)),
    rows: Math.max(2, Math.floor(h / 268))
  }
}

function sizeBoard(n, cols, count) {
  n.style.setProperty('--desk-columns', Math.max(1, cols))
  n.style.maxHeight = Math.ceil(count / Math.max(1, cols)) * 390 + 'px'
}

export { deskSlots, placeChain, deskOrder, deskSpace, sizeBoard }
