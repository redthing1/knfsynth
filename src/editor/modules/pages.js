import { tableTravel, groupPath, followScan, defs } from '../../knf/patch/catalog.js'
import { span } from '../fabric/elements.js'
import { pagesFor, pageForField } from '../model/pages.js'
import { editor, val } from '../workspace/context.js'
import { knob, segments } from '../workspace/controls.js'
import { followBand } from '../workspace/listening.js'
import { live, refresh } from '../workspace/live.js'
import { unison } from './unison.js'
import { travel } from './table/travel.js'
import { bodyPair } from './resonator/pair.js'

const views = { unison, pair: bodyPair }

function badge(button, m, id) {
  if (id === 'unison') {
    const count = span('stack-count')
    button.append(count)
    live(button, () => {
      const n = val(m, 'unison')
      count.classList.toggle('single', n === 1)
      count.textContent = '×' + n
      button.title = m.name + ' · ' + n + (n === 1 ? ' voice' : ' voices')
    })
  }
  if (id === 'scan') {
    const arrow = span('scan-status')
    button.append(arrow)
    live(button, () => {
      const mode = val(m, 'clock')
      arrow.textContent = ['→', '↻', '↔', ''][mode]
      button.title = 'Scan · ' + tableTravel.clock.options[mode]
      const other = val(m, 'groupClock')
      if (val(m, 'cycles').group && other !== followScan) {
        arrow.textContent = '×2'
        button.title += ' · Group ' + tableTravel.clock.options[other]
      }
    })
  }
}

// keep shared dials in place and build each secondary editor on first use.
export function modulePages(m) {
  const layout = pagesFor(m)
  if (!layout) return
  const { pages } = layout
  const state = (editor.view.together || editor.view).pages
  const paired = m.kind === 'body' && (val(m, 'coupling') || val(m, 'aim') || val(m, 'pickup'))
  let selection = state.get(m.id) ?? (paired ? 'pair' : '')
  if (selection === 'groupScan' && !val(m, 'cycles')?.group) selection = 'scan'
  let current = Math.max(
    0,
    pages.findIndex((p) => p.id === selection)
  )
  const tabs = pages.filter((p) => !p.parent)
  const last = new Map()
  const tabFor = (page) => tabs.findIndex((t) => t.id === (page.parent || page.id))
  const names = tabs.map((p) => ({ name: p.label + ' · ' + m.name, text: p.label }))
  const tab = segments('Edit ' + m.name, names, names[tabFor(pages[current])].name, (_, i) =>
    show(last.get(tabs[i].id) ?? pages.indexOf(tabs[i]))
  )
  tab.classList.add('module-pages')
  tabs.forEach((page, i) => badge(tab.children[i], m, page.id))

  const mounted = []
  let strip

  function show(index, initial = false) {
    const page = pages[index]
    const tab = page.parent || page.id
    if (tab === 'scan' && !initial) followBand(m, page.id === 'groupScan')
    last.set(tab, index)
    if (!mounted[index]) {
      const group = page.id === 'groupScan'
      const selectScan = (group) => {
        show(pages.findIndex((p) => p.id === (group ? 'groupScan' : 'scan')))
        // the new page replaces the range selector under the keyboard.
        const selected = mounted[current].body.querySelector('.scan-select [aria-checked="true"]')
        selected?.focus({ preventScroll: true })
      }
      const body = group || page.id === 'scan' ? travel(m, group, selectScan) : views[page.id](m)
      const dials = page.dials
        .filter((k) => k !== 'spreadY' || val(m, 'cycles').rows.length > 1)
        .map((k) => (group ? knob(m, groupPath[k], defs.table[k].name) : knob(m, k)))
      strip.before(body)
      strip.prepend(...dials)
      mounted[index] = { body, dials }
    }
    state.set(m.id, page.id)
    strip.parentElement.dataset.page = page.id
    current = index
    mounted.forEach(({ body, dials }, i) => {
      body.hidden = i !== index
      for (const dial of dials) dial.hidden = i !== index
    })
    refresh()
  }

  function mount(card, content, dials, controls) {
    strip = dials
    mounted.push({ body: content, dials: controls })
    card.showField = (key) => {
      const index = pageForField(layout, current, key)
      tab.parameter.set(tabFor(pages[index]), true)
      show(index)
      mounted[index].body.showField?.(key)
    }
    if (current) show(current, true)
  }
  return { tab, mount, shared: (key) => layout.shared.includes(key) }
}
