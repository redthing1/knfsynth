import { $ } from '../fabric/elements.js'

function into(n, region) {
  if (!n || !region) return
  const a = n.getBoundingClientRect(),
    b = region.getBoundingClientRect()
  if (a.top < b.top || a.height > b.height) region.scrollTop += a.top - b.top - 2
  else if (a.bottom > b.bottom) region.scrollTop += a.bottom - b.bottom + 2
  if (a.left < b.left || a.width > b.width) region.scrollLeft += a.left - b.left - 2
  else if (a.right > b.right) region.scrollLeft += a.right - b.right + 2
}

function editorRegion(node) {
  const row = node?.closest('.focus-row')
  return row && getComputedStyle(row).overflowY === 'auto' ? row : $('#editors')
}

export { into, editorRegion }
