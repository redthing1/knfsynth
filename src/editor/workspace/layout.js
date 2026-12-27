import { defs } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { div, span, row, head, panel, gap, pressed, $, icon, short } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { constituents, incoming } from '../model/patch.js'
import { bankEditor } from '../modules/bank.js'
import { busPanel, modulePanel, drawingLink } from '../modules/panel.js'
import { lower } from '../panels/modulation.js'
import { newPad, padActions } from '../panels/performance.js'
import { strike } from '../panels/play.js'
import { rangeBadge, rangeToolbar, rangeView } from '../panels/ranges.js'
import { ruleButton } from '../panels/repeat.js'
import { refreshStrip } from '../panels/strip.js'
import { timeToolbar, timeline } from '../panels/time.js'
import { together } from '../panels/together.js'
import { rename, partActions, partMenu, addFx, addSound, moduleActions } from './actions.js'
import { fullEditor, deskSpace, sizeBoard } from './board.js'
import { get, part, val, editor } from './context.js'
import { ioNames, number, fader, power, segments } from './controls.js'
import { selected } from './focus.js'
import { tap as viewTap, monitorLabel, solo } from './listening.js'
import { live, refresh } from './live.js'
import { closeBank, open as viewOpen, openPart, selectPad, selectStroke } from './navigation.js'
import { read } from './readout.js'
import { resizeRail } from './resize.js'
import { into } from './scroll.js'

const padMark = (b, id) => {
  b.dataset.pad = id
  return b
}

function devices(b) {
  if (!b) return [...editor.session.p.bus, editor.session.p.echo, editor.session.p.main]
  return constituents(b)
}

function shortcut(m, b) {
  const route = m.to ? get(m.to) : null
  const name = m.name === 'Oscillator' ? 'Osc' : m.name === 'Pulse train' ? 'Pulse' : m.name
  const key = short(
    (b?.name || 'Output') + ' · ' + m.name,
    name,
    () => viewOpen(m.id),
    'node-button'
  )
  key.dataset.jump = m.id
  if (route) key.title += ' → ' + route.name
  return key
}

function flow(b) {
  const lane = div('quick-flow')
  const inputs = b.sources.filter((m) => m.to)
  for (const m of inputs) {
    const to = get(m.to)
    const arrow = live(span('audio-link'), (n) => {
      n.textContent = ioNames[val(m, 'link')] + ' →'
      n.title = m.name + ' → ' + to.name + ' · ' + defs.osc.link.options[val(m, 'link')]
    })
    const direct = live(span('direct', '+'), (n) => {
      const on = val(m, 'level') > 0 || incoming(editor.session.p, m.id, 'level').length
      n.style.opacity = on ? 1 : 0
      n.title = on ? 'Also mixed directly' : ''
    })
    lane.append(row('audio-edge', shortcut(m, b), arrow, shortcut(to, b), direct))
  }
  const chain = div('quick-flow dry-flow')
  for (const m of devices(b)) {
    if (m.to) continue
    if (chain.childNodes.length) chain.append(span('connector', b.sources.includes(m) ? '+' : '›'))
    chain.append(shortcut(m, b))
  }
  lane.append(chain)
  return lane
}

function partTarget(lane, b) {
  lane.dataset.part = b?.id || 'bus'
  lane.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.target.closest('button,input,.setting,[data-control]'))
      return
    openPart(b)
  })
  return lane
}

function groupCard(b) {
  const s = editor.session
  const name = short('Edit ' + b.name, b.name, () => openPart(b), 'flat part-name')
  name.addEventListener('dblclick', () => rename(b))
  const h = row(
    'part-top',
    power(b),
    name,
    gap(),
    b.rule && ruleButton(b),
    solo(b),
    menu(b.name + ' options', () => partActions(b), '', 'plain')
  )
  const lane = partTarget(panel('map-entry', h), b)
  const gain = row(
    'part-fader',
    fader(b.amp, 'level', { horizontal: true, length: 116 }),
    number(b.amp, 'level')
  )
  lane.append(flow(b), gain)
  live(lane, (n) =>
    n.classList.toggle('muted', !val(b, 'on') || (!!s.solo && s.solo !== b.id && s.solo !== b.pad))
  )
  return lane
}

function padList() {
  const s = editor.session
  const list = div('pads')
  s.p.pads.forEach((d, i) => {
    const b = short('Edit ' + d.name, d.name, () => selectPad(d.id, ''), 'pad-select')
    b.tabIndex = 0
    pressed(b, s.pad === d.id)
    const tap = icon('Strike ' + d.name, 'right', (e) => strike(d, e.shiftKey), 'key pad-hit')
    list.append(padMark(row('pad', tap, b), d.id))
  })
  return panel(
    'pad-bank inset',
    head('group-label', 'Kit', gap(), solo(s.padData), menu('Add a drum pad', newPad, '+ Pad')),
    list
  )
}

function sidebar() {
  const s = editor.session,
    v = editor.view
  const main = $('#map')
  const padTop = $('.pads', main)?.scrollTop || 0
  const old = $('.map-parts', main)?.scrollTop || 0
  const region = div('map-parts', s.group.map(groupCard))
  const bar = head(
    'group-label',
    s.kit ? s.padData.name : 'Parts',
    s.kit && menu('Pad settings', () => padActions(s.padData), '', 'plain'),
    gap(),
    menu('Add parallel part', partMenu, '+ Part', 'key')
  )
  const sums = div('quick-flow')
  if (s.p.bus.length) {
    const dry = row('audio-edge', span('audio-link', 'Dry'))
    for (const m of s.p.bus) dry.append(shortcut(m))
    sums.append(dry)
  }
  sums.append(
    span('audio-link', 'Return'),
    shortcut(s.p.echo),
    span('connector', '›'),
    shortcut(s.p.main)
  )
  const bus = partTarget(
    panel(
      'map-return',
      row(
        'part-top',
        short('Edit shared output', 'Shared', () => openPart(null), 'flat part-name'),
        gap(),
        menu('Add shared insert', () => addFx(null), '+ FX', 'key')
      ),
      sums
    ),
    null
  )
  main.replaceChildren(...(s.kit ? [padList()] : []), bar, region, bus, resizeRail())
  region.scrollTop = old
  if (s.kit) {
    $('.pads', main).scrollTop = padTop
    into($('.pad[data-pad="' + s.pad + '"]'), $('.pads'))
  }
}

function addButtons(b) {
  const actions = row('builders')
  if (b) actions.append(menu('Add source to ' + b.name, () => addSound(b), '+ Source', 'key'))
  actions.append(menu('Insert into ' + (b?.name || 'shared output'), () => addFx(b), '+ FX', 'key'))
  return actions
}

function rackRow(b) {
  const id = b?.id || 'bus',
    v = editor.view,
    folded = v.collapsed.has(id),
    label = b?.name || 'Shared output'
  const fold = short(
    (folded ? 'Expand ' : 'Fold ') + label,
    label,
    () => {
      if (folded) v.collapsed.delete(id)
      else v.collapsed.add(id)
      workspace()
    },
    'flat fold'
  )
  fold.prepend(symbol(folded ? 'right' : 'down'))
  fold.setAttribute('aria-expanded', !folded)
  const bar = head(
    'rack-bar',
    fold,
    b && solo(b),
    b && editor.layout === 'Rack' && rangeBadge(b),
    gap(),
    addButtons(b)
  )
  if (b) bar.append(menu(label + ' options', () => partActions(b), '', 'plain'))
  const block = div('rack-row', bar)
  block.dataset.chain = id
  if (folded) return block
  const modules = devices(b)
  const strip = div('rack-strip')
  for (const m of modules)
    strip.append(m.kind === 'main' ? busPanel() : modulePanel(m, v.detail.has(m.id)))
  block.append(strip)
  return block
}

function desk() {
  const { view: v, session: s } = editor
  const hot = get(v.focus),
    owner = part(v.focus)
  const primary = devices(owner)
  const candidates = [...primary, ...devices()].map((m) => m.id)
  const kept = v.kept,
    prev = v.slots
  // Four is the ordinary desk. A larger working set is allowed to grow.
  // Always leave a place for a new selection, even on a very small screen.
  const capacity = Math.max(4, kept.length + 1)
  const slots = Array(capacity).fill(null)
  for (let i = 0; i < capacity; i++) if (kept.includes(prev[i])) slots[i] = prev[i]
  for (const id of kept) if (!slots.includes(id)) slots[slots.indexOf(null)] = id
  const place = (id) => {
    if (slots.includes(id) || !slots.includes(null)) return
    const old = prev.indexOf(id)
    slots[old !== -1 && !slots[old] ? old : slots.indexOf(null)] = id
  }
  if (primary.some((m) => m.id === v.focus) && prev.includes(v.focus)) place(v.focus)
  for (const id of candidates) place(id)
  if (!slots.includes(v.focus)) {
    const free = slots.findLastIndex((x) => !kept.includes(x))
    if (free >= 0) slots[free] = v.focus
  }
  const board = div('board')
  const seat = (id) => board.append(fullEditor(get(id)))
  for (const id of slots) if (id) seat(id)
  // Bigger desks have room for the rest of this path, shared output,
  // and neighbouring paths. Resize only adds or removes these extras.
  const order = [...new Set([...candidates, ...s.group.flatMap(devices).map((m) => m.id)])]
  board.fit = () => {
    const { cols, rows } = deskSpace(board.parentNode)
    const capacity = Math.max(4, cols * rows)
    const keep = new Set([...slots, ...v.kept, v.focus].filter(Boolean))
    const more = (id) => !keep.has(id)
    for (const id of order) if (keep.size < capacity) keep.add(id)
    for (const node of [...board.children])
      if (more(node.dataset.module) && !node.querySelector('[data-active]')) node.remove()
    const have = new Set([...board.children].map((n) => n.dataset.module))
    for (const id of order) if (!more(id) && !have.has(id)) seat(id)
    v.slots = [...board.children].map((n) => n.dataset.module)
    // Use a whole number of rows when just a few slots are populated.
    const count = Math.min(cols, Math.ceil(v.slots.length / 2))
    sizeBoard(board, count, v.slots.length)
  }
  return board
}

function scopes() {
  const s = editor.session,
    pad = s.padData,
    labels = ['Shared', pad.main, pad.alt]
  const scope = segments('Edit stroke', labels, labels[['', 'A', 'B'].indexOf(s.scope)], (_, i) =>
    selectStroke(['', 'A', 'B'][i])
  )
  const play = icon(
    'Hear ' + (s.scope === 'B' ? pad.alt : pad.main),
    'right',
    () => strike(pad, s.scope === 'B'),
    'key strike'
  )
  let reset = null
  if (s.scope)
    reset = live(
      icon('Restore all shared settings on this stroke', 'links', () =>
        s.edit('Restore shared settings', (p) => delete p.local[s.local])
      ),
      (n) => {
        n.disabled = !Object.keys(s.p.local[s.local] || {}).length
      }
    )
  return row('scopes', span('pad-name', pad.name), scope, play, reset)
}

function context() {
  const { session: s, view: v, layout } = editor
  const region = $('#context')
  region.replaceChildren()
  if (v.bankId) {
    const m = get(v.bankId)
    region.hidden = false
    const name = v.together ? 'Editors' : layout
    region.append(short('Back to ' + name, '‹ ' + name, closeBank))
    if (s.kit) region.append(scopes())
    region.append(span('desk-owner', part(m.id).name), power(m), span('bank-name', m.name))
    drawingLink(region, m)
    region.append(
      viewTap(m),
      menu(m.name + ' options', () => moduleActions(m), '', 'plain')
    )
    return
  }
  if (v.together) {
    region.hidden = false
    together.header(region)
    if (s.kit) region.append(scopes())
    return
  }
  if (s.kit) region.append(scopes())
  if (layout === 'Rack' && !s.kit) {
    region.hidden = true
    return
  }
  region.hidden = false
  if (layout === 'Ranges') region.append(gap(), rangeToolbar())
  if (layout === 'Time') region.append(gap(), timeToolbar())
  else if (layout === 'Desk') {
    const b = part(v.focus)
    region.append(
      span('desk-owner', b?.name || 'Shared'),
      row(
        'desk-chain',
        devices(b).map((m) => shortcut(m, b))
      ),
      gap(),
      addButtons(b)
    )
    if (v.kept.length)
      region.append(
        short('Release all kept editors', 'Unpin', () => {
          v.kept = []
          workspace()
        })
      )
  }
}

function swapEditor(id) {
  const { view: v, layout } = editor
  if (v.bankId || v.together || (layout !== 'Desk' && layout !== 'Rack')) return false
  const card = (key) => $('#editors .module[data-module="' + key + '"]')
  if (!card(id)) return false

  // a different oscillator can change the available FM and sync connections
  // on its neighbours. inserts only change their own controls.
  const m = get(id)
  const b = part(id)
  const affected = b?.sources.includes(m) ? b.sources : [m]
  for (const node of affected) {
    const big = layout === 'Desk' || v.detail.has(node.id)
    card(node.id)?.replaceWith(modulePanel(node, big))
  }

  if (b) {
    const lane = $('#map [data-part="' + b.id + '"] .quick-flow')
    lane?.replaceWith(flow(b))
  } else $('#map [data-jump="' + id + '"]')?.replaceWith(shortcut(m))

  read()
  if (editor.session.monitor === id) monitorLabel()
  if (v.aux === 'Routes' || v.aux === 'Pattern') lower()
  else refreshStrip()
  refresh()
  return true
}

function workspace() {
  const { session: s, view: v, layout } = editor
  const surface = $('#editors'),
    old = surface.scrollTop
  const ok = new Set([...s.group.flatMap(constituents), ...devices()].map((x) => x.id))
  if (!ok.has(v.focus)) v.focus = s.editorFor()
  v.part = part(v.focus)?.id || 'bus'
  v.kept = v.kept.filter((id) => ok.has(id))
  together.refreshGroup(ok)
  if (v.bankId !== v.focus || get(v.focus)?.kind !== 'bank') v.bankId = null
  context()
  if (v.bankId) {
    surface.dataset.layout = 'Partials'
    surface.replaceChildren(bankEditor(get(v.bankId)))
    surface.scrollTop = v.scroll.Partials ?? 0
    selected()
    refresh()
    return
  }
  if (v.together) {
    surface.dataset.layout = 'Together'
    const board = together.board()
    surface.replaceChildren(board)
    board.fit()
    surface.scrollTop = v.scroll.Together ?? 0
    selected()
    refresh()
    return
  }
  surface.dataset.layout = layout
  if (layout === 'Rack') surface.replaceChildren(div('rack', s.group.map(rackRow), rackRow(null)))
  if (layout === 'Desk') {
    const board = desk()
    surface.replaceChildren(board)
    board.fit()
  }
  if (layout === 'Ranges') surface.replaceChildren(rangeView(rackRow))
  if (layout === 'Time') surface.replaceChildren(timeline())
  surface.scrollTop = v.scroll[layout] ?? old
  selected()
  refresh()
}

export { devices, sidebar, workspace, swapEditor, context }
