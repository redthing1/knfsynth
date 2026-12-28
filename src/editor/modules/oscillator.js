import { stackControls, tableTravel } from '../../knf/patch/catalog.js'
import { span } from '../fabric/elements.js'
import { editor, val } from '../workspace/context.js'
import { knob, segments } from '../workspace/controls.js'
import { live, refresh } from '../workspace/live.js'
import { unison } from './unison.js'
import { travel } from './table/travel.js'

const stack = {
  id: 'unison',
  label: 'Unison',
  body: unison,
  dials: ['detune', 'spacing', 'wander', 'stereo', 'width'],
  owns: (k) => ['width', 'spreadX', 'spreadY'].includes(k) || Object.hasOwn(stackControls, k)
}
const scan = {
  id: 'scan',
  label: 'Scan',
  body: travel,
  dials: ['time', 'curve', 'fade'],
  owns: (k) => Object.hasOwn(tableTravel, k)
}

function voiceCount(button, m) {
  const count = span('stack-count')
  button.append(count)
  live(button, () => {
    const n = val(m, 'unison')
    count.textContent = '×' + n
    button.title = m.name + ' · ' + n + (n === 1 ? ' voice' : ' voices')
  })
}

// the level and output always stay put. build each editor on its first
// visit and use the same page lookup when following a modulation route.
export function oscillatorPages(m) {
  const state = (editor.view.together || editor.view).pages
  const pages = [{ id: 'tone', label: 'Tone' }, stack]
  if (m.kind === 'table') pages.push(scan)
  let current = Math.max(
    0,
    pages.findIndex((p) => state.get(m.id) === p.id)
  )
  const names = pages.map((p) => ({ name: p.label + ' · ' + m.name, text: p.label }))
  const tab = segments('Edit ' + m.name, names, names[current].name, (_, i) => show(i))
  tab.classList.add('tone-pages')
  voiceCount(tab.children[1], m)
  if (pages.includes(scan)) {
    const badge = span('scan-status')
    tab.children[2].append(badge)
    live(badge, () => {
      const mode = val(m, 'clock')
      badge.textContent = ['→', '↻', '↔', ''][mode]
      badge.parentElement.title = 'Scan · ' + tableTravel.clock.options[mode]
    })
  }

  const shared = (key) => key === 'level' || key === 'pan' || key === 'depth'
  const views = []
  let strip

  function show(index) {
    const page = pages[index]
    if (!views[index]) {
      const body = page.body(m)
      const dials = page.dials.map((k) => knob(m, k))
      strip.before(body)
      strip.prepend(...dials)
      views[index] = { body, dials }
    }
    if (index) state.set(m.id, page.id)
    else state.delete(m.id)
    current = index
    views.forEach(({ body, dials }, i) => {
      body.hidden = i !== index
      for (const dial of dials) dial.hidden = i !== index
    })
    refresh()
  }

  function mount(card, content, dials, controls) {
    strip = dials
    views.push({ body: content, dials: controls })
    card.showField = (key) => {
      if (shared(key)) return
      if (pages[current] === scan && ['seek', 'row'].includes(key)) return
      const index = pages.findIndex((p) => p.owns?.(key))
      tab.parameter.set(Math.max(0, index))
    }
    if (current) show(current)
  }

  return { tab, mount, shared }
}
