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
import { busPanel, modulePanel, drawingLink } from '../modules/panel.js'
import { lower } from '../panels/modulation.js'
import { newPad, padActions } from '../panels/performance.js'
import { compareButton } from '../panels/stroke_compare.js'
import { padTarget, strike, strokeTabs } from '../panels/play.js'
import { rangeToolbar, rangeView } from '../panels/ranges.js'
import { ruleButton } from '../panels/repeat.js'
import { refreshStrip } from './strip.js'
import { timeToolbar, timeline } from '../panels/time.js'
import { together } from '../panels/together.js'
import { rename } from './commands.js'
import { insertButton, modInsert, sourceEffect } from './insert_actions.js'
import { addSound } from './source_picker.js'
import { sendButton } from './sends.js'
import { partActions, partMenu, moduleActions } from './actions.js'
import { createBoard, deskCard } from './desk/board.js'
import { get, part, partName, val, editor, selectedPort } from './context.js'
import { level, power } from './controls.js'
import { devices, flow, sharedFlow } from './flow.js'
import { selected } from './focus.js'
import { tap as viewTap, solo } from './listening.js'
import { live, refresh } from './live.js'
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
      editor.redraw.editors()
    },
    'flat fold'
  )
  fold.prepend(symbol(folded ? 'right' : 'down'))
  fold.setAttribute('aria-expanded', !folded)
  const bar = head('rack-bar', fold, b && solo(b), gap(), addButtons(b))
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
  region.hidden = !s.kit && !origin && layout === 'Desk'
  if (layout === 'Ranges') region.append(gap(), rangeToolbar())
  if (layout === 'Time') region.append(gap(), timeToolbar())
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
  if (v.drawingId || v.together || layout !== 'Desk') return false
  const card = (key) => $('#editors .module[data-module="' + key + '"]')
  if (!card(id)) return false
  const restore = rememberPaths()

  // a swap can change ports, driver names and response plots throughout
  // one part. rebuild that path and leave the other parts mounted.
  const b = part(id)
  for (const node of devices(b)) {
    const previous = card(node.id)
    if (!previous) continue
    const next = deskCard(node)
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
  const { view: v, layout } = editor
  const surface = $('#editors'),
    old = surface.scrollTop
  const restore = rememberPaths()
  const draw = v.drawingId && drawingEditors[get(v.drawingId)?.kind]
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
  if (layout === 'Desk') {
    const board = createBoard()
    surface.replaceChildren(board)
    board.fit()
  }
  if (layout === 'Ranges') surface.replaceChildren(rangeView(rackRow))
  if (layout === 'Time') surface.replaceChildren(timeline())
  surface.scrollTop = layout === 'Desk' ? v.desk.current.scroll : (v.scroll[layout] ?? old)
  restore()
  selected()
  refresh()
}

export { devices, sidebar, workspace, swapEditor, context }
