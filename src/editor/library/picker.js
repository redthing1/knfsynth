import { div, el, icon, mark, pressed, row, span, $ } from '../fabric/elements.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { symbol } from '../fabric/symbols.js'
import { folders, matching } from './collection.js'
import { item, list } from './controls.js'
import { results as resultList } from './results.js'

export function picker(library, preferences, actions, add) {
  const query = mark(el('input', ''), 'Find sound')
  query.placeholder = 'Find sound'
  query.spellcheck = false
  const clear = icon('Clear search', 'close', () => {
    query.value = ''
    filter()
    query.focus()
  })
  const tree = list('Sound library', true)
  tree.classList.add('library-tree')
  const rows = resultList(result)
  const results = rows.node
  let device, entries, folder
  let active = library.find((e) => e.current)
  let matches = []

  function navigation() {
    const groups = folders(entries, preferences)
    const same = ({ filter }) =>
      ['bank', 'device', 'category', 'starred'].every((key) => filter[key] === folder?.[key])
    const selected = groups.find(same) || groups[0]
    folder = selected.filter
    tree.replaceChildren(
      ...groups.map((g) => {
        const b = item(g.title, String(g.count), () => {
          folder = g.filter
          for (const peer of tree.children) pressed(peer, peer === b)
          filter()
        })
        if (g.nested) b.classList.add('nested')
        if (g.filter.starred) b.prepend(symbol('star'))
        b.tabIndex = g === selected ? 0 : -1
        return pressed(b, g === selected)
      })
    )
  }

  function show(kind, preserve = false) {
    if (kind !== device) folder = null
    device = kind
    entries = kind ? library.filter((e) => e.device === kind) : library
    navigation()
    filter(preserve)
  }

  function refresh(next) {
    library = next
    active = library.find((entry) => entry.key === active?.key)
    show(device, true)
  }

  function personal(key) {
    query.value = ''
    folder = { bank: 'Personal' }
    active = library.find((entry) => entry.key === key)
    show(device)
    focus()
  }

  const button = (index) => rows.row(index)?.querySelector('[data-sound]')

  function choose(index, focus, audition = false) {
    const previous = $('[data-sound][aria-pressed=true]', results)
    if (previous) {
      pressed(previous, false)
      previous.tabIndex = -1
    }
    active = matches[index]
    const next = rows.reveal(index)?.querySelector('[data-sound]')
    if (next) {
      pressed(next, true)
      next.tabIndex = 0
      if (focus) next.focus({ preventScroll: true })
    }
    actions.select(active, query.value)
    if (active && audition) actions.hear()
  }

  function starButton(entry) {
    const key = entry.favorite
    if (!key) return span('session-mark', '•')
    const name = 'Favourite ' + entry.title
    const star = icon(
      name,
      'star',
      () => {
        const on = !preferences.starred(key)
        preferences.star(key, on)
        pressed(star, on)
        navigation()
        if (folder.starred) {
          filter()
          focus()
        } else button(matches.indexOf(active))?.focus({ preventScroll: true })
      },
      'icon favourite'
    )
    star.tabIndex = -1
    star.title = name + ' · F'
    return pressed(star, preferences.starred(key))
  }

  function result(index) {
    const entry = matches[index]
    const variation = entry.ingredients.length > 1 ? 'A / B' : ''
    const label = entry.detail ?? entry.style ?? (folder.category ? variation : entry.category)
    const name = item(entry.title, label, () => choose(index, true, true))
    if (entry.detail)
      mark(name, [entry.title, label, entry.category, entry.filename].filter(Boolean).join(' · '))
    if (entry.filename) name.classList.add('personal-file')
    name.dataset.sound = entry.key
    name.tabIndex = entry === active ? 0 : -1
    name.addEventListener('dblclick', actions.enter)
    const star = starButton(entry)
    onContext(name, (_, point) => {
      const commands = actions.commands(entry, () => choose(index, true))
      if (entry.favorite)
        commands.push({
          name: preferences.starred(entry.favorite) ? 'Remove favourite' : 'Add favourite',
          action: () => star.click()
        })
      return openCommands(name, entry.title, commands, point)
    })
    return row('result', star, pressed(name, entry === active))
  }

  function filter(preserve = false) {
    clear.hidden = !query.value
    matches = matching(entries, { ...folder, query: query.value }, preferences)
    rows.reset(matches.length)
    const index = Math.max(0, matches.indexOf(active))
    // importing files must leave a current preview or borrow selection alone.
    rows.centre(index)
    if (!preserve) choose(index, false)
  }

  function focus() {
    if (!matches.length) return query.focus()
    const index = Math.max(0, matches.indexOf(active))
    choose(index, true)
  }

  tree.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight') return
    focus()
    e.preventDefault()
  })

  results.onkeydown = (e) => {
    if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
    const index = matches.indexOf(active)
    const next = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: matches.length - 1 }[
      e.key
    ]
    if (next != null) {
      if (matches[next]) choose(next, true, true)
    } else if (e.key === 'ArrowLeft') $('[aria-pressed=true]', tree)?.focus()
    else if (e.key === 'ArrowRight') actions.inspect()
    else if (e.key === 'Enter') actions.enter()
    else if (e.key.toLowerCase() === 'f') rows.row(index)?.querySelector('.favourite')?.click()
    else return
    e.preventDefault()
  }

  query.oninput = () => filter()
  query.onkeydown = (e) => {
    if (e.isComposing || e.ctrlKey || e.metaKey) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const delta = e.key === 'ArrowDown' ? 1 : -1
      const current = Math.max(0, matches.indexOf(active))
      const index = query.value || !matches[current + delta] ? current : current + delta
      if (matches[index]) choose(index, true, true)
    } else if (e.key === 'Enter') {
      if (!active && matches.length) choose(0)
      actions.enter()
    } else return
    e.preventDefault()
  }

  return {
    tree,
    node: div('library-sounds', row('sound-find', query, clear, add), results),
    results,
    focus,
    dispose: rows.dispose,
    show,
    refresh,
    personal,
    search: () => {
      query.focus()
      query.select()
    }
  }
}
