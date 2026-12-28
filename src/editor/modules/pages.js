import { tableTravel } from '../../knf/patch/catalog.js'
import { span } from '../fabric/elements.js'
import { pagesFor, pageForField } from '../model/pages.js'
import { editor, val } from '../workspace/context.js'
import { knob, segments } from '../workspace/controls.js'
import { live, refresh } from '../workspace/live.js'
import { unison } from './unison.js'
import { travel } from './table/travel.js'
import { bodyPair } from './resonator/pair.js'

const views = { unison, scan: travel, pair: bodyPair }

function badge(button, m, id) {
  if (id === 'unison') {
    const count = span('stack-count')
    button.append(count)
    live(button, () => {
      const n = val(m, 'unison')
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
  const selection = state.get(m.id) ?? (paired ? 'pair' : '')
  let current = Math.max(
    0,
    pages.findIndex((p) => p.id === selection)
  )
  const names = pages.map((p) => ({ name: p.label + ' · ' + m.name, text: p.label }))
  const tab = segments('Edit ' + m.name, names, names[current].name, (_, i) => show(i))
  tab.classList.add('module-pages')
  pages.forEach((page, i) => badge(tab.children[i], m, page.id))

  const mounted = []
  let strip

  function show(index) {
    const page = pages[index]
    if (!mounted[index]) {
      const body = views[page.id](m)
      const dials = page.dials.map((k) => knob(m, k))
      strip.before(body)
      strip.prepend(...dials)
      mounted[index] = { body, dials }
    }
    state.set(m.id, page.id)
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
    card.showField = (key) => tab.parameter.set(pageForField(layout, current, key))
    if (current) show(current)
  }
  return { tab, mount, shared: (key) => layout.shared.includes(key) }
}
