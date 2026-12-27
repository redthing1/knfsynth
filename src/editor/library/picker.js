import { div, el, icon, mark, pressed, row, short, span, $ } from '../fabric/elements.js'
import { openMenu } from '../fabric/menu.js'
import { symbol } from '../fabric/symbols.js'
import { segments } from '../workspace/controls.js'
import { matching } from './collection.js'
import { item } from './controls.js'
import { results as resultList } from './results.js'

function filterMenu(label, values, current, choose) {
  const options = [label, ...new Set(values)].map((name) => ({ name }))
  let selected = Math.max(
    0,
    options.findIndex((v) => v.name === current)
  )
  const text = span('library-name', options[selected].name)
  const field = short(label, text, () => {
    openMenu(field, label, options, selected, (index) => {
      selected = index
      text.textContent = options[index].name
      choose(index ? text.textContent : '')
    })
  })
  field.append(symbol('down'))
  field.setAttribute('aria-haspopup', 'listbox')
  field.setAttribute('aria-expanded', 'false')
  return field
}

export function picker(library, preferences, select, enter, inspect, add) {
  const query = mark(el('input', ''), 'Find sound')
  query.placeholder = 'Find sound'
  query.spellcheck = false
  const list = resultList(result)
  const results = list.node
  const filters = { query: '', bank: '', category: '', starred: false }
  let entries = library
  let device = null
  let only
  const controls = row('sound-filter')
  const instruments = segments(
    'Source instrument',
    ['Both', 'Voice', 'Drum'],
    'Both',
    (name, i) => {
      device = i ? name : null
      scope()
    }
  )

  function menu(label, key) {
    const values = entries.map((e) => e[key])
    if (key === 'category') values.sort()
    if (!values.includes(filters[key])) filters[key] = ''
    return filterMenu(label, values, filters[key], (value) => {
      filters[key] = value
      filter()
    })
  }

  function scope(preserve = false) {
    const kind = only || device
    entries = kind ? library.filter((e) => e.device === kind) : library
    controls.replaceChildren(menu('All banks', 'bank'), menu('Category', 'category'))
    filter(preserve)
  }

  function show(kind) {
    only = kind
    instruments.hidden = !!only
    scope()
  }

  function refresh(next) {
    library = next
    active = library.find((entry) => entry.key === active?.key)
    scope(true)
  }

  function personal(key) {
    query.value = filters.query = filters.category = ''
    filters.bank = 'Personal'
    filters.starred = false
    pressed(stars, false)
    if (!only) {
      device = null
      instruments.parameter.set(0, true)
    }
    active = library.find((entry) => entry.key === key)
    scope()
    focus()
  }

  const stars = pressed(
    icon('Favourites', 'star', () => {
      filters.starred = !filters.starred
      pressed(stars, filters.starred)
      filter()
    }),
    false
  )

  let active = entries.find((e) => e.current)
  let matches = []
  const button = (index) => list.row(index)?.querySelector('[data-sound]')

  function choose(index, focus) {
    const previous = $('[data-sound][aria-pressed=true]', results)
    if (previous) {
      pressed(previous, false)
      previous.tabIndex = -1
    }
    active = matches[index]
    const next = list.reveal(index)?.querySelector('[data-sound]')
    if (next) {
      pressed(next, true)
      next.tabIndex = 0
      if (focus) next.focus({ preventScroll: true })
    }
    select(active, filters.query)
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
        if (filters.starred) {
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
    const label = entry.detail ?? entry.category
    const name = item(entry.title, label, () => choose(index, true))
    if (entry.detail)
      mark(name, [entry.title, label, entry.category, entry.filename].filter(Boolean).join(' · '))
    if (entry.filename) name.classList.add('personal-file')
    name.dataset.sound = entry.key
    name.tabIndex = entry === active ? 0 : -1
    name.addEventListener('dblclick', enter)
    return row('result', starButton(entry), pressed(name, entry === active))
  }

  function filter(preserve = false) {
    matches = matching(entries, filters, preferences)
    list.reset(matches.length)
    const index = Math.max(0, matches.indexOf(active))
    // adding files must not audition the first search result or disturb a borrow selection.
    if (preserve) list.reveal(index)
    else choose(index, false)
  }

  function focus() {
    if (!active && matches.length) return choose(0, true)
    const current = list.reveal(matches.indexOf(active))?.querySelector('[data-sound]')
    if (current) current.focus()
    else query.focus()
  }

  results.onkeydown = (e) => {
    if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
    const index = matches.indexOf(active)
    const next = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: matches.length - 1 }[
      e.key
    ]
    if (next != null) {
      if (matches[next]) choose(next, true)
    } else if (e.key === 'ArrowRight') inspect()
    else if (e.key === 'Enter') enter()
    else if (e.key.toLowerCase() === 'f') list.row(index)?.querySelector('.favourite')?.click()
    else return
    e.preventDefault()
  }

  query.oninput = () => {
    filters.query = query.value
    filter()
  }
  query.onkeydown = (e) => {
    if (e.isComposing || e.ctrlKey || e.metaKey) return
    if (e.key === 'ArrowDown') focus()
    else if (e.key === 'Enter') {
      if (!active && matches.length) choose(0)
      enter()
    } else return
    e.preventDefault()
  }

  return {
    node: div(
      'library-sounds',
      row('sound-find', query, stars, add),
      instruments,
      controls,
      results
    ),
    results,
    focus,
    dispose: list.dispose,
    show,
    refresh,
    personal,
    search: () => query.focus()
  }
}
