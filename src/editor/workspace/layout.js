import { div, span, row, head, panel, gap } from '../fabric/elements.js'
import { menu } from '../fabric/controls.js'
import { icon as controlIcon } from '../fabric/symbols.js'
import { constituents, incoming } from '../model/patch.js'
import { closeBank, bankEditor } from '../modules/bank.js'
import { ioNames, busPanel, modulePanel, drawingLink } from '../modules/modules.js'
import { lower } from '../panels/modulation.js'
import { newPad, padActions } from '../panels/performance.js'
import { strike } from '../panels/play.js'
import { rangeBadge, rangeToolbar, rangeView, showZone } from '../panels/ranges.js'
import { ruleButton } from '../panels/repeat.js'
import { refreshStrip } from '../panels/strip.js'
import { timeToolbar, timeline } from '../panels/time.js'
import { together } from '../panels/together.js'
import {
  setSolo,
  open as viewOpen,
  openPart,
  rename,
  partActions,
  selectPad,
  partMenu,
  addFx,
  addSound,
  selectStroke,
  tap as viewTap,
  moduleActions
} from './actions.js'
import {
  icon,
  short,
  pressed,
  get,
  part,
  val,
  live,
  number,
  fader,
  power,
  $,
  $$,
  segments,
  refresh
} from './base.js'
import { editor as studio } from './context.js'
import { resizeRail, trackSurface } from './resize.js'
import { read, monitorLabel, renderTop } from './toolbar.js'
import { defs } from '../../knf/patch/catalog.js'

const padMark = (b, id) => {
  b.dataset.pad = id
  return b
}

function solo(b) {
  const key = short('Solo ' + b.name, 'S', () => setSolo(b.id), 'solo')
  key.dataset.solo = b.id
  return live(key, (n) => pressed(n, studio.session.solo === b.id))
}

function devices(b) {
  if (!b) return [...studio.session.p.bus, studio.session.p.echo, studio.session.p.main]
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
      const on = val(m, 'level') > 0 || incoming(studio.session.p, m.id, 'level').length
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
  const s = studio.session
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
  const s = studio.session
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
  const s = studio.session,
    v = studio.view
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

function toggleMap(value) {
  const work = $('#work')
  const open = value ?? !work.classList.contains('show-map')
  work.classList.toggle('show-map', open)
  pressed($('#show-map'), open)
  if (open) {
    revealPart()
    if (studio.session.kit) into($('.pad[data-pad="' + studio.session.pad + '"]'), $('.pads'))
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
    v = studio.view,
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
  fold.prepend(controlIcon(folded ? 'right' : 'down'))
  fold.setAttribute('aria-expanded', !folded)
  const bar = head(
    'rack-bar',
    fold,
    b && solo(b),
    b && studio.layout === 'Rack' && rangeBadge(b),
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

const fullEditor = (m) => (m.kind === 'main' ? busPanel() : modulePanel(m, true))
function deskSpace(parent) {
  const w = parent.clientWidth,
    h = parent.clientHeight
  return {
    cols: w < 715 ? 1 : w < 1220 ? 2 : Math.max(3, Math.floor(w / 410)),
    rows: Math.max(2, Math.floor(h / 268))
  }
}

function sizeBoard(n, cols, count) {
  n.style.setProperty('--desk-columns', Math.max(1, cols))
  n.style.maxHeight = Math.ceil(count / Math.max(1, cols)) * 390 + 'px'
}

function desk() {
  const { view: v, session: s } = studio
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
  const s = studio.session,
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
  const { session: s, view: v, layout } = studio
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

function visibleEditor(id) {
  const b = part(id)
  return $('#editors').dataset.layout === 'Time' && b && !$('#editors [data-module="' + id + '"]')
    ? b.amp.id
    : id
}

function selected() {
  const { view: v, session: s } = studio
  if (!v) return
  v.part = part(v.focus)?.id || 'bus'
  s.rememberEditor(v.focus)
  const shown = visibleEditor(v.focus)
  for (const n of $$('[data-keep]')) pressed(n, v.kept.includes(n.dataset.keep))
  for (const n of $$('[data-jump]')) {
    pressed(n, n.dataset.jump === v.focus)
    n.classList.toggle('pinned', v.kept.includes(n.dataset.jump))
  }
  for (const n of $$('[data-module]')) n.classList.toggle('current', n.dataset.module === shown)
  for (const n of $$('[data-part]')) {
    const current = n.dataset.part === v.part
    n.classList.toggle('current', current)
    $('.part-name', n).setAttribute('aria-current', current)
  }
  into($('#context [data-jump="' + v.focus + '"]'), $('#context .desk-chain'))
  trackSurface()
}

function swapEditor(id) {
  const { view: v, layout } = studio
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
  if (studio.session.monitor === id) monitorLabel()
  if (v.aux === 'Routes' || v.aux === 'Pattern') lower()
  else refreshStrip()
  refresh()
  return true
}

function workspace() {
  const { session: s, view: v, layout } = studio
  const editor = $('#editors'),
    old = editor.scrollTop
  const ok = new Set([...s.group.flatMap(constituents), ...devices()].map((x) => x.id))
  if (!ok.has(v.focus)) v.focus = s.editorFor()
  v.part = part(v.focus)?.id || 'bus'
  v.kept = v.kept.filter((id) => ok.has(id))
  together.refreshGroup(ok)
  if (v.bankId !== v.focus || get(v.focus)?.kind !== 'bank') v.bankId = null
  context()
  if (v.bankId) {
    editor.dataset.layout = 'Partials'
    editor.replaceChildren(bankEditor(get(v.bankId)))
    editor.scrollTop = v.scroll.Partials ?? 0
    selected()
    refresh()
    return
  }
  if (v.together) {
    editor.dataset.layout = 'Together'
    const board = together.board()
    editor.replaceChildren(board)
    board.fit()
    editor.scrollTop = v.scroll.Together ?? 0
    selected()
    refresh()
    return
  }
  editor.dataset.layout = layout
  if (layout === 'Rack') editor.replaceChildren(div('rack', s.group.map(rackRow), rackRow(null)))
  if (layout === 'Desk') {
    const board = desk()
    editor.replaceChildren(board)
    board.fit()
  }
  if (layout === 'Ranges') editor.replaceChildren(rangeView(rackRow))
  if (layout === 'Time') editor.replaceChildren(timeline())
  editor.scrollTop = v.scroll[layout] ?? old
  selected()
  refresh()
}

function into(n, region) {
  if (!n || !region) return
  const a = n.getBoundingClientRect(),
    b = region.getBoundingClientRect()
  if (a.top < b.top || a.height > b.height) region.scrollTop += a.top - b.top - 2
  else if (a.bottom > b.bottom) region.scrollTop += a.bottom - b.bottom + 2
  if (a.left < b.left || a.width > b.width) region.scrollLeft += a.left - b.left - 2
  else if (a.right > b.right) region.scrollLeft += a.right - b.right + 2
}

function revealPart() {
  into($('.map-parts [data-part="' + studio.view.part + '"]'), $('.map-parts'))
}

function editorRegion(node) {
  const row = node?.closest('.focus-row')
  return row && getComputedStyle(row).overflowY === 'auto' ? row : $('#editors')
}

function reveal(id, overview = false) {
  const n = $('[data-module="' + visibleEditor(id) + '"]')
  const region = n?.closest('.motions') || editorRegion(n)
  if (!overview || region !== $('#editors')) into(n, region)
  if (studio.layout === 'Ranges') showZone(studio.view.part)
  if (n && n.closest('#editors') && !studio.view.bankId)
    studio.view.scroll[$('#editors').dataset.layout] = $('#editors').scrollTop
  if (studio.view.together) into($('#context [data-jump="' + id + '"]'), $('#context .desk-chain'))
  revealPart()
  trackSurface()
}

function setView(view) {
  if (view === studio.layout && !studio.view.bankId && !studio.view.together) return
  if (!studio.view.bankId && !studio.view.together)
    studio.view.scroll[studio.layout] = $('#editors').scrollTop
  studio.view.bankId = null
  studio.view.together = null
  studio.layout = view
  renderTop()
  workspace()
  reveal(studio.view.focus, view === 'Ranges')
  studio.documents.navigate()
}

export {
  solo,
  devices,
  sidebar,
  toggleMap,
  workspace,
  swapEditor,
  selected,
  editorRegion,
  reveal,
  revealPart,
  into,
  setView,
  context,
  deskSpace,
  sizeBoard,
  fullEditor
}
