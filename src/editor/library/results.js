import { div, mark } from '../fabric/elements.js'

// keep scrolling native. only mount the rows near the window and the
// focused row, so scrolling by pointer never steals keyboard focus.
export function results(render) {
  const rows = div('result-rows')
  const empty = div('library-empty', 'No sounds')
  const node = mark(div('library-list results', rows, empty), 'Sounds')
  node.setAttribute('role', 'group')

  const mounted = new Map()
  let count = 0
  let height = 0

  function mount(index) {
    const row = render(index)
    row.style.top = index * height + 'px'
    rows.append(row)
    mounted.set(index, row)
    return row
  }

  function draw() {
    if (!count || !height) return
    const start = Math.max(0, Math.floor(node.scrollTop / height) - 4)
    const end = Math.min(count, Math.ceil((node.scrollTop + node.clientHeight) / height) + 4)
    for (const [i, row] of mounted) {
      if ((i < start || i >= end) && !row.contains(document.activeElement)) {
        row.remove()
        mounted.delete(i)
      }
    }
    for (let i = start; i < end; i++) if (!mounted.has(i)) mount(i)
  }

  function reset(size) {
    count = size
    mounted.clear()
    rows.replaceChildren()
    empty.hidden = !!count
    if (count && !height) height = mount(0).offsetHeight
    rows.style.height = height * count + 'px'
  }

  function centre(index) {
    if (index < 0 || index >= count) return
    const before = Math.floor(node.clientHeight / height / 2)
    node.scrollTop = Math.max(0, index - before) * height
    draw()
  }

  function reveal(index) {
    if (index < 0 || index >= count) return
    const top = index * height
    const bottom = top + height + 2 * rows.offsetTop
    if (node.scrollTop > top) node.scrollTop = top
    else if (node.scrollTop + node.clientHeight < bottom)
      node.scrollTop = bottom - node.clientHeight
    draw()
    return mounted.get(index)
  }

  const size = new ResizeObserver(draw)
  size.observe(node)
  node.addEventListener('scroll', draw)
  return {
    node,
    reset,
    centre,
    reveal,
    dispose: () => size.disconnect(),
    row: (index) => mounted.get(index)
  }
}
