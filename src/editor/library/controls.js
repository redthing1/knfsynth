import { audioLinks } from '../../knf/patch/catalog.js'
import { div, span, mark, short } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'

function item(name, detail, onClick, check = false) {
  const b = short(
    name,
    [check && symbol('check'), span('library-name', name), span('library-detail', detail)],
    onClick,
    'flat'
  )
  b.title = [name, detail].filter(Boolean).join(' · ')
  return b
}

function list(label, autoSelect) {
  const group = mark(div('library-list'), label)
  group.setAttribute('role', 'group')
  group.addEventListener('focusin', (e) => {
    for (const b of group.children) b.tabIndex = b === e.target ? 0 : -1
  })
  group.onkeydown = (e) => {
    const items = Array.from(group.children)
    const i = items.indexOf(e.target)
    const next = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: items.length - 1 }[e.key]
    if (next == null) return
    items[next]?.focus()
    if (autoSelect && items[next]?.getAttribute('aria-pressed') === 'false') items[next].click()
    e.preventDefault()
  }
  return group
}

function path(b) {
  const operators = b.sources
    .filter((m) => m.to)
    .map(
      (m) =>
        m.name + ' ' + audioLinks[m.link].short + ' → ' + b.sources.find((t) => t.id === m.to).name
    )
  const dry = b.sources
    .filter((m) => !m.to)
    .map((m) => m.name)
    .join(' + ')
  const input = operators.length ? operators.join(' · ') : dry
  return [input, ...b.fx.map((m) => m.name)].join(' › ')
}

export { item, list, path }
