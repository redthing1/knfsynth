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

// read a split through the selected branch first. follow nested choices
// in the same direction without changing the mixer's row order.
function deskOrder(nodes, path = []) {
  const following = new Map()
  for (const { stage, lane } of path) {
    if (stage.kind === 'parallel') following.set(stage.id, [...lane.fx])
  }
  for (const fx of nodes) {
    if (!fx.driver) continue
    if (!following.has(fx.driver)) following.set(fx.driver, [])
    following.get(fx.driver).push(fx)
  }
  if (!following.size) return nodes
  const order = new Set()
  function add(m) {
    if (order.has(m)) return
    order.add(m)
    m.modFx?.forEach(add)
    following.get(m.id)?.forEach(add)
  }
  nodes.forEach(add)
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
