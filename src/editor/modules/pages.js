import { tableTravel, groupPath, followScan, defs } from '../../knf/patch/catalog.js'
import { div, row, span, short, pressed } from '../fabric/elements.js'
import { pagesFor, pageForField } from '../model/pages.js'
import { separated } from '../model/outlets.js'
import { wiresAt } from '../model/oscillators.js'
import { linkName } from '../workspace/driver.js'
import { wires } from './wires.js'
import { editor, param, val, part, pairedBody } from '../workspace/context.js'
import { knob, level, segments } from '../workspace/controls.js'
import { tap, followBand, followRing } from '../workspace/listening.js'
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
import { circuit } from './filter/circuit.js'

const views = {
  circuit,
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

function layerFields(m, page, face) {
  const [plot, ...controls] = views[page.id](m)
  plot.dataset.listen = m.id
  plot.dataset.band = page.band
  const mix = param(m, page.layer)
  const value = (v) => (v ? mix.compact(v) : 'Off')
  const amount = row('layer-amount', tap(m, page.band), level(m, page.layer, 'layer-level', value))
  const fields = div('parameters layer-fields', amount, plot, ...controls)
  const wave = face.querySelector('.display .waveform')
  const compare = () => wave.compareSetting(page.layer, 0)
  const clear = () => wave.compareSetting(page.layer)
  fields.addEventListener('pointerenter', compare)
  fields.addEventListener('pointerleave', clear)
  fields.addEventListener('focusin', compare)
  fields.addEventListener('focusout', clear)
  return live(fields, () => fields.classList.toggle('silent', !mix.value))
}

function badge(button, m, page) {
  const { id, layer } = page
  if (layer) {
    button.dataset.listen = m.id
    button.dataset.band = page.band
    live(button, () => {
      const value = val(m, layer)
      const amount = value ? Math.round(value) + '%' : 'Off'
      const title = page.label + ' · ' + amount + ' · Hold M to hear alone'
      if (button.title === title) return
      button.classList.toggle('mixed', !!value)
      button.title = title
    })
  }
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
export function modulePages(m, linkDials) {
  let layout = pagesFor(m)
  if (!layout) return
  if (linkDials) {
    if (!wiresAt(part(m.id), m).length) return
    layout = { ...layout, shared: [...layout.shared, ...linkDials] }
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

  if (layout.toggle) badge(tab, m, pages[1])
  else {
    tab.classList.add('module-pages')
    tabs.forEach((page, i) => badge(tab.children[i], m, page))
  }

  const mounted = []
  let strip, depth

  function show(index, initial = false) {
    const page = pages[index]
    const section = page.parent || page.id
    if (layout.toggle) pressed(tab, !!index)
    last.set(section, index)
    if (!mounted[index] && page.layer) {
      const body = layerFields(m, page, mounted[0].body)
      mounted[0].body.append(body)
      mounted[index] = { body, dials: [] }
    } else if (!mounted[index]) {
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
    tab.parameter?.set(tabFor(page), true)
    mounted.forEach(({ body, dials }, i) => {
      const visible = i === index || (i === 0 && !!page.layer)
      body.hidden = !visible
      for (const dial of dials) dial.hidden = !visible
    })
    mounted[0].body.selectLayer?.(page.layer, () => show(0))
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
      show(index)
      if (wire) mounted[index].body.reveal(source)
      else mounted[index].body.showField?.(key)
    }
    if (current) show(current, true)
  }
  return { tab, mount, shared: (key) => layout.shared.includes(key) }
}
