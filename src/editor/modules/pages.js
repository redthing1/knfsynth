import { isAudioDriver, tableTravel, groupPath, followScan, defs } from '../../knf/patch/catalog.js'
import { span, short, pressed } from '../fabric/elements.js'
import { pagesFor, pageForField } from '../model/pages.js'
import { separated } from '../model/outlets.js'
import { wiresAt } from '../model/oscillators.js'
import { linkName } from '../workspace/driver.js'
import { wires } from './wires.js'
import { editor, val, part, pairedBody } from '../workspace/context.js'
import { knob, segments } from '../workspace/controls.js'
import { followBand, followRing } from '../workspace/listening.js'
import { selectPort } from '../workspace/ports.js'
import { live, refresh } from '../workspace/live.js'
import { partStack } from './part_stack.js'
import { unison } from './unison/editor.js'
import { pulse } from './pulse.js'
import { divide } from './divide.js'
import { travel } from './table/travel.js'
import { bodyPair } from './resonator/pair.js'
import { strike } from './resonator/strike.js'
import { air } from './resonator/air.js'
import { touch } from './resonator/touch.js'
import { taps } from './taps.js'
import { absorption } from './room.js'
import { place } from './room_place.js'
import { walls } from './room_walls.js'

const views = {
  partStack,
  unison,
  pulse,
  divide,
  wires,
  strike,
  touch,
  pair: bodyPair,
  air,
  taps,
  place,
  walls,
  absorption
}

function badge(button, m, id) {
  if (id === 'unison' || id === 'partStack') {
    const count = span('stack-count')
    button.append(count)
    live(button, () => {
      const owner = id === 'partStack' ? part(m.id) : m
      const n = val(owner, id === 'partStack' ? 'stack' : 'unison')
      count.classList.toggle('single', n === 1)
      count.textContent = '×' + n
      button.title = owner.name + ' · ' + n + (n === 1 ? ' voice' : ' voices')
    })
  }
  if (id === 'wires') {
    const connected = wiresAt(part(m.id), m)
    if (!connected.length) button.textContent = '+ Link'
    else if (connected.length > 1) {
      const inputs = connected.filter((w) => w.to === m.id).length
      const all = connected.length
      button.textContent = all + (inputs === all ? ' inputs' : inputs ? ' links' : ' targets')
    } else {
      const [wire] = connected
      const label = span('wire-label')
      button.replaceChildren(label)
      live(button, () => {
        const text = linkName(wire, m)
        button.classList.toggle('bypassed', !val(wire, 'on'))
        if (text === label.textContent) return
        label.textContent = text
        button.title = linkName(wire)
        button.setAttribute('aria-label', button.title + ' · ' + m.name)
      })
    }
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
export function modulePages(m, toneDials) {
  let layout = pagesFor(m)
  if (!layout) return
  if (isAudioDriver(m)) {
    if (!wiresAt(part(m.id), m).length) return
    // Keep the same compact set of sound controls as the rack.
    layout = { ...layout, shared: [...layout.shared, ...toneDials(m, false)] }
  }
  const { pages } = layout
  const state = (editor.view.together || editor.view).pages
  const paired = m.kind === 'body' && pairedBody(m)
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
  const tab = layout.toggle
    ? pressed(
        short(names[1].name, names[1].text, () => show(current ? 0 : 1), 'key page-toggle'),
        !!current
      )
    : segments('Edit ' + m.name, names, names[tabFor(pages[current])].name, (_, i) =>
        show(pageFor(tabs[i]))
      )

  function pageFor(tab) {
    if (tab.id === 'scan' && separated(m) && val(m, 'cycles').group) {
      const group = editor.view.bandPorts.has(m.id)
      return pages.findIndex((p) => p.id === (group ? 'groupScan' : 'scan'))
    }
    return last.get(tab.id) ?? pages.indexOf(tab)
  }

  if (layout.toggle) badge(tab, m, pages[1].id)
  else {
    tab.classList.add('module-pages')
    tabs.forEach((page, i) => badge(tab.children[i], m, page.id))
  }

  const mounted = []
  let strip, depth

  function show(index, initial = false) {
    const page = pages[index]
    const section = page.parent || page.id
    if (layout.toggle) pressed(tab, !!index)
    last.set(section, index)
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
    if (m.kind === 'body' && !initial) followRing(m, mounted[index].body.partner?.())
    state.set(m.id, page.id)
    if (section === 'scan' && !initial) {
      if (separated(m)) selectPort(m, page.id === 'groupScan')
      else followBand(m, page.id === 'groupScan')
    }
    strip.parentElement.dataset.page = page.id
    if (depth) depth.hidden = page.id === 'wires'
    current = index
    mounted.forEach(({ body, dials }, i) => {
      body.hidden = i !== index
      for (const dial of dials) dial.hidden = i !== index
    })
    refresh()
  }

  function mount(card, content, dials, controls) {
    strip = dials
    depth = dials.querySelector('[data-knob$=".depth"]')
    mounted.push({ body: content, dials: controls })
    card.showField = (key, source = m.id, opening) => {
      const wire = source !== m.id && editor.session.byId.get(source)?.kind === 'wire'
      const index = wire
        ? pages.findIndex((p) => p.id === 'wires')
        : pageForField(layout, current, key, opening)
      if (index < 0) return
      tab.parameter?.set(tabFor(pages[index]), true)
      show(index)
      if (wire) mounted[index].body.reveal(source)
      else mounted[index].body.showField?.(key)
    }
    if (current) show(current, true)
  }
  return { tab, mount, shared: (key) => layout.shared.includes(key) }
}
