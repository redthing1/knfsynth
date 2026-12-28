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

// a compact host can show less than one editor. when jumping into a
// mixer preserve its active row, even if the title scrolls out of view.
function showEditor(node, region) {
  if (!node || !region) return
  const row =
    node.offsetHeight > region.clientHeight &&
    node.querySelector('.return-strip.current,.feed-strip.current')
  into(row || node, region)
}

function editorRegion(node) {
  const row = node?.closest('.focus-row')
  return row && getComputedStyle(row).overflowY === 'auto' ? row : $('#editors')
}

export { into, editorRegion, showEditor }
