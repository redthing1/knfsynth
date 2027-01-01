// keep the same working set as the window gets shorter. a row can scroll
// out of view without giving up its place to the next visited editor.
export function deskSpace({ clientWidth, clientHeight }) {
  const cols = Math.max(1, Math.floor(clientWidth / 384))
  const rows = Math.max(1, Math.floor(clientHeight / 212))
  const capacity = Math.max(4, cols * Math.max(2, rows))
  return { cols, rows, capacity }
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

// the last row shares its width equally, even with fewer editors.
export function adjacentSlot(index, count, columns, direction) {
  if (direction === 'ArrowLeft') return index - 1
  if (direction === 'ArrowRight') return index + 1

  const row = index - (index % columns)
  const next = row + (direction === 'ArrowUp' ? -columns : columns)
  if (next < 0 || next >= count) return -1
  const center = (index - row + 0.5) / Math.min(columns, count - row)
  return next + Math.floor(center * Math.min(columns, count - next))
}
