export function deskSpace({ clientWidth, clientHeight }) {
  const cols = Math.max(1, Math.floor(clientWidth / 384))
  const rows = Math.max(1, Math.floor(clientHeight / 212))
  return { cols, rows }
}

export function deskColumns({ cols, rows }, count) {
  // prefer two useful rows over a single row of tall, narrow plots.
  const minimum = rows >= 2 && count > 2 ? 2 : 1
  const lines = Math.max(minimum, Math.ceil(count / cols))
  return Math.max(1, Math.ceil(count / lines))
}

export function setColumns(board, columns) {
  board.style.setProperty('--desk-columns', Math.max(1, columns))
}

// Expanded editors span a row. Use the layout already on screen, including
// partial rows, so a keyboard move matches a drop at the same position.
export function adjacentSlot(rects, index, direction) {
  if (direction === 'ArrowLeft') return index - 1
  if (direction === 'ArrowRight') return index + 1

  const here = rects[index]
  const centre = here.left + here.width / 2
  const step = direction === 'ArrowUp' ? -1 : 1
  let next = index + step
  while (rects[next]?.top === here.top) next += step
  if (!rects[next]) return -1

  const row = rects[next].top
  while (rects[next - 1]?.top === row) next--
  while (rects[next + 1]?.top === row && rects[next + 1].left <= centre) next++
  return next
}
