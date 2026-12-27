;(function (K, U) {
  'use strict'
  const { div, span, head, short, pressed } = U

  function item(name, detail, onClick, check = false) {
    const b = short(
      name,
      [check && K.icon('check'), span('borrow-name', name), span('borrow-detail', detail)],
      onClick,
      'flat'
    )
    b.title = [name, detail].filter(Boolean).join(' · ')
    return b
  }

  function list(label, autoSelect) {
    const group = U.mark(div('borrow-list'), label)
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

  function picker(select, enter) {
    const entries = U.documents.sources()
    const search = U.mark(U.el('input', ''), 'Find sound')
    search.placeholder = 'Find sound'
    search.spellcheck = false
    const sounds = list('Sounds', true)
    let entry
    function choose(source) {
      entry = source
      for (const b of sounds.children) pressed(b, b.dataset.sound === entry.key)
      select(entry)
    }

    function filter() {
      const query = search.value.trim().toLowerCase()
      const matches = entries.filter((e) =>
        (e.title + ' ' + e.category).toLowerCase().includes(query)
      )
      sounds.replaceChildren(
        ...matches.map((e) => {
          const b = item(e.title, e.category, () => choose(e))
          b.dataset.sound = e.key
          b.tabIndex = e === entry ? 0 : -1
          return pressed(b, e === entry)
        })
      )
      if (!matches.length) {
        entry = null
        sounds.append(div('borrow-empty', 'No sounds'))
        select(null)
      } else if (!matches.includes(entry)) {
        sounds.firstChild.tabIndex = 0
        choose(matches[0])
      }
    }

    search.oninput = filter
    search.onkeydown = (e) => {
      if (e.isComposing || e.ctrlKey || e.metaKey) return
      if (e.key === 'ArrowDown') sounds.querySelector('[aria-pressed=true]')?.focus()
      else if (e.key === 'Enter') enter()
      else return
      e.preventDefault()
    }
    function start(active = false) {
      if (active) entries.sort((a, b) => Number(!!b.current) - Number(!!a.current))
      filter()
      search.focus()
    }
    return { node: div('borrow-sounds', head('', search), sounds), list: sounds, start }
  }

  function side(file, patch, choose) {
    if (!file.other) return
    return U.segments('Source side', ['A', 'B'], patch === file.patch ? 'A' : 'B', (_, i) =>
      choose(i ? file.other : file.patch)
    )
  }

  function path(b) {
    const operators = b.sources
      .filter((m) => m.to)
      .map(
        (m) => m.name + ' ' + U.ioNames[m.link] + ' → ' + b.sources.find((t) => t.id === m.to).name
      )
    const dry = b.sources
      .filter((m) => !m.to)
      .map((m) => m.name)
      .join(' + ')
    const input = operators.length ? operators.join(' · ') : dry
    return [input, ...b.fx.map((m) => m.name)].join(' › ')
  }

  U.sounds = { picker, side, item, list, path }
})(KNF, KNF.Instruments.UI)
