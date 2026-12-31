import { groups } from '../model/groups.js'
import { chain } from '../model/chain.js'
import { menu } from '../fabric/controls.js'
import {
  div,
  span,
  row,
  head,
  panel,
  gap,
  pressed,
  $,
  $$,
  icon,
  short
} from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { contactEditor } from '../modules/contact/editor.js'
import { bankEditor } from '../modules/partials/editor.js'
import { tableEditor } from '../modules/table/editor.js'
import { busPanel, modulePanel, fullEditor, drawingLink } from '../modules/panel.js'
import { lower } from '../panels/modulation.js'
import { newPad, padActions } from '../panels/performance.js'
import { compareButton } from '../panels/stroke_compare.js'
import { padTarget, strike, strokeTabs } from '../panels/play.js'
import { rangeBadge, rangeToolbar, rangeView } from '../panels/ranges.js'
import { ruleButton } from '../panels/repeat.js'
import { refreshStrip } from './strip.js'
import { timeToolbar, timeline } from '../panels/time.js'
import { together } from '../panels/together.js'
import { rename } from './commands.js'
import { insertButton, modInsert, sourceEffect } from './insert_actions.js'
import { addSound } from './source_picker.js'
import { sendButton } from './sends.js'
import { partActions, partMenu, moduleActions } from './actions.js'
import { deskSlots, placeChain, deskOrder, deskSpace, sizeBoard } from './board.js'
import {
  get,
  part,
  partName,
  val,
  editor,
  contactOwner,
  harmonicSelection,
  selectedPort
} from './context.js'
import { level, power } from './controls.js'
import { devices, flow, sharedFlow, focusPath, workingChain } from './flow.js'
import { selected } from './focus.js'
import { listen, tap as viewTap, solo, followSelection } from './listening.js'
import { live, paintControls, refresh } from './live.js'
import {
  closeDrawing,
  visitOrigin,
  open as viewOpen,
  openField,
  openPart,
  returnFromVisit,
  selectPad,
  selectStroke
} from './navigation.js'
import { read } from './readout.js'
import { resizeRail } from './resize.js'
import { into } from './scroll.js'

const drawingEditors = { bank: bankEditor, table: tableEditor, contact: contactEditor }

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
  const stack = short(
    'Edit ' + b.name + ' voice stack',
    '',
    () => openField(b.amp.id, 'stackDetune', false),
    'flat part-count'
  )
  live(stack, () => {
    const count = val(b, 'stack')
    stack.hidden = count === 1
    stack.textContent = '×' + count
  })
  const h = row(
    'part-top',
    power(b),
    name,
    gap(),
    stack,
    b.rule && ruleButton(b),
    solo(b),
    menu(b.name + ' options', () => partActions(b), '', 'plain')
  )
  const lane = partTarget(panel('map-entry', h), b)
  const gain = level(b.amp, 'level', 'part-fader')
  lane.append(flow(b), gain)
  live(lane, (n) => n.classList.toggle('muted', !val(b, 'on') || !s.inSolo(b)))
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
    list.append(padTarget(row('pad', tap, b), d))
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
    s.kit ? padTarget(span('pad-name', s.padData.name), s.padData) : 'Parts',
    s.kit && menu('Pad settings', () => padActions(s.padData), '', 'plain'),
    gap(),
    menu('Add parallel part', partMenu, '+ Part', 'key')
  )
  const bus = partTarget(
    panel(
      'map-return',
      row(
        'part-top',
        short('Edit shared output', 'Shared', () => openPart(null), 'flat part-name'),
        gap(),
        insertButton(null, { name: 'Add shared insert' })
      ),
      sharedFlow()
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

function addButtons(b, focus) {
  const actions = row('builders')
  if (b) actions.append(addSound(b))
  const split = (b?.fx || editor.session.p.bus).some(chain.isMixer)
  const gap = focus && chain.branchGap(editor.session.p, focus)
  if (b?.sources.includes(focus) && groups.mixer(b)) {
    actions.append(sourceEffect(focus, { port: selectedPort(focus), describe: true }))
  } else if (gap?.source) {
    actions.append(modInsert(gap.source, { index: gap.index }))
  } else if (gap) {
    const { owner, index } = gap
    const name = index
      ? 'Insert after ' + focus.name + ' on ' + owner.name
      : 'Insert into ' + owner.name
    const text = span('fx-caption', '+ FX · ' + owner.name)
    actions.append(insertButton(owner, { name, index, text }))
  } else {
    const end = b?.name || 'Shared'
    const settings = split ? { name: 'Add effect at end of ' + end, text: '+ FX · End' } : {}
    actions.append(insertButton(b, settings))
  }
  if (b) actions.append(sendButton(b))
  return actions
}

function rackPanel(m) {
  return m.kind === 'main' ? busPanel() : modulePanel(m, editor.view.detail.has(m.id))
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
  for (const m of modules) strip.append(rackPanel(m))
  block.append(strip)
  return block
}

// a split belongs to the branch containing it. on Desk one routing
// panel owns that whole tree, including any pinned nested mixers.
function panelRoot(id) {
  const m = get(id)
  if (!m || !chain.isMixer(m)) return id
  const { through } = chain.locate(editor.session.p, m)
  return through[0]?.stage.id || id
}

function tallMixer(graph) {
  if (
    graph.lanes.some((lane) =>
      lane.fx.some((fx) => chain.isMixer(fx) && !editor.view.collapsed.has(fx.id))
    )
  )
    return true
  if (graph.kind !== 'groups') return graph.lanes.length > 4

  const owner = part(graph.id) || editor.session.p
  let rows = graph.lanes.length
  if (graph === groups.mixer(owner) && groups.members(owner).length) rows++
  for (const lane of graph.lanes) rows += groups.connections(owner, lane).length
  return rows > 4
}

function desk() {
  const { view, session } = editor
  const board = div('board')
  function afterDrag() {
    if (!board.isConnected) return
    board.fit()
    selected()
    refresh()
  }

  board.fit = () => {
    // moving a captured control would cancel the edit mid-drag.
    const active = board.querySelector('[data-active]')
    if (active) {
      active.addEventListener('lostpointercapture', afterDrag, { once: true })
      return
    }

    const { cols, rows } = deskSpace(board.parentNode)
    const panel = session.panelId(view.focus)
    const focus = panelRoot(panel)
    const owner = part(focus)
    const { near, path } = workingChain(view.focus, panel)
    const panels = (nodes) => nodes.map((m) => panelRoot(m.id))
    const nodes = owner ? [...devices(owner), ...devices()] : devices()
    const signal = panels(deskOrder(nodes, path))
    const candidates = [...panels(near), ...signal, ...panels(session.group.flatMap(devices))]
    const selected = get(focus)
    const mixer = chain.isMixer(selected) ? selected : near.find(chain.isMixer)
    const graph = mixer && get(panelRoot(mixer.id))
    const wide = cols >= 2 && !!graph && tallMixer(graph)
    board.style.setProperty('--desk-height', board.parentNode.clientHeight + 'px')
    const kept = [...new Set([...(graph ? [graph.id] : []), ...view.kept.map(panelRoot)])]
    const slots = deskSlots(
      { focus, kept, slots: view.slots },
      candidates,
      cols * rows,
      wide ? 1 : 0
    )

    // the mixer stays within reach while the other editors follow its branches.
    const next = placeChain(slots, signal, kept)
    const mounted = new Map([...board.children].map((node) => [node.dataset.module, node]))
    for (const [id, node] of mounted) if (!next.includes(id)) node.remove()
    next.forEach((id, i) => {
      const node = mounted.get(id) ?? fullEditor(get(id), true)
      node.classList.toggle('tall-split', wide && id === graph.id)
      const here = board.children[i]
      if (here !== node) board.insertBefore(node, here ?? null)
    })

    view.slots = next
    const cells = next.length + Number(wide)
    const count = Math.min(cols, Math.ceil(cells / 2))
    sizeBoard(board, count, cells)
  }
  return board
}

function scopes() {
  const s = editor.session,
    pad = s.padData
  const scope = strokeTabs(pad, s.scope, selectStroke, true)
  const play = icon(
    'Hear ' + (s.scope === 'B' ? pad.alt : pad.main),
    'right',
    () => strike(pad, s.scope === 'B'),
    'key strike'
  )
  return row('scopes', padTarget(span('pad-name', pad.name), pad), scope, play, compareButton(pad))
}

function context() {
  const { session: s, view: v, layout } = editor
  const region = $('#context')
  const origin = visitOrigin()
  region.replaceChildren()
  if (v.drawingId) {
    const m = get(v.drawingId)
    region.hidden = false
    const name = v.together ? 'Editors' : layout
    region.append(short('Back to ' + name, '‹ ' + name, closeDrawing))
    if (s.kit) region.append(scopes())
    region.append(span('desk-owner', part(m.id).name), power(m), span('drawing-name', m.name))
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
  if (origin) {
    const name = origin.kind === 'part' ? partName(origin) : origin.name
    const label = span('short-name', '‹ ' + origin.name)
    region.append(short('Back to ' + name, label, returnFromVisit, 'key visit-back'))
  }
  if (s.kit) region.append(scopes())
  if (layout === 'Rack' && !s.kit && !origin) {
    region.hidden = true
    return
  }
  region.hidden = false
  if (layout === 'Ranges') region.append(gap(), rangeToolbar())
  if (layout === 'Time') region.append(gap(), timeToolbar())
  else if (layout === 'Desk') {
    const b = part(s.panelId(v.focus))
    const strip = focusPath(b, v.focus)
    const owner = span('desk-owner', b?.name || 'Shared')
    if (b) owner.dataset.part = b.id
    region.append(owner, strip, addButtons(b, s.laneFor(v.focus) || get(v.focus)))
    // selection scrolls the strip synchronously, including keyboard jumps.
    paintControls(strip)
    if (v.kept.length)
      region.append(
        short('Release all kept editors', 'Unpin', () => {
          v.kept = []
          workspace()
        })
      )
  }
}

// editors can be rebuilt while working on a path beyond the first page.
function rememberPaths() {
  const positions = $$('#editors [data-paths]')
    .filter((n) => n.scrollTop)
    .map((n) => [n.dataset.paths, n.scrollTop])
  return () => {
    for (const [id, offset] of positions) {
      const list = $('#editors [data-paths="' + id + '"]')
      if (list) list.scrollTop = offset
    }
  }
}

function swapEditor(id) {
  const { view: v, layout } = editor
  if (v.drawingId || v.together || (layout !== 'Desk' && layout !== 'Rack')) return false
  const card = (key) => $('#editors .module[data-module="' + key + '"]')
  if (!card(id)) return false
  const restore = rememberPaths()

  // a swap can change ports, driver names and response plots throughout
  // one part. rebuild that path and leave the other parts mounted.
  const b = part(id)
  const desk = layout === 'Desk'
  for (const node of devices(b)) {
    if (desk && panelRoot(node.id) !== node.id) continue
    const previous = card(node.id)
    if (!previous) continue
    const next = desk ? fullEditor(node, true) : rackPanel(node)
    if (previous.classList.contains('tall-split')) next.classList.add('tall-split')
    previous.replaceWith(next)
  }

  if (b) {
    const lane = $('#map [data-part="' + b.id + '"] .quick-flow')
    lane?.replaceWith(flow(b))
  } else $('#map .map-return .quick-flow')?.replaceWith(sharedFlow())
  context()
  restore()

  read()
  if (editor.session.monitor === id) editor.redraw.monitor()
  if (['Routes', 'Pattern', 'Motion', 'Repeat'].includes(v.aux)) lower()
  else refreshStrip()
  refresh()
  return true
}

function workspace() {
  const { session: s, view: v, layout } = editor
  const surface = $('#editors'),
    old = surface.scrollTop
  const restore = rememberPaths()
  const ok = new Set([...s.group.flatMap(devices), ...devices()].map((x) => x.id))
  together.refreshGroup()
  if (!v.together && !ok.has(s.panelId(v.focus))) v.focus = s.editorFor()
  v.part = part(s.panelId(v.focus))?.id || 'bus'
  if (!v.together) v.kept = v.kept.filter((id) => ok.has(id))
  const draw = v.drawingId === v.focus && drawingEditors[get(v.focus)?.kind]
  if (!draw) v.drawingId = null
  // a different stroke or undo can change both the selection and its audio outlet.
  const spectral = s.band === 'harmonics'
  if (['frame', 'contact', 'partial'].includes(s.band) || spectral) {
    const owner = s.band === 'contact' ? contactOwner(get(s.monitor))?.id : s.monitor
    if (
      !owner ||
      owner !== v.drawingId ||
      (spectral && harmonicSelection(get(s.monitor)).v.mode === 'Wave')
    )
      listen('')
    else followSelection(get(s.monitor), s.band)
  }
  context()
  if (draw) {
    surface.dataset.layout = 'Drawing'
    surface.replaceChildren(draw(get(v.drawingId)))
    surface.scrollTop = v.scroll.Drawing ?? 0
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
    restore()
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
  restore()
  selected()
  refresh()
}

export { devices, sidebar, workspace, swapEditor, context }
