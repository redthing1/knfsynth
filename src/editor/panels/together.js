import { modulators } from '../../knf/patch/catalog.js'
import { editorGroups } from '../model/route_groups.js'
import { editorPicker } from './route_editors.js'
import { sourceEditor } from './motion.js'
import { kitStrip } from './performance.js'
import { cmd, span, row, div, pressed, $, $$, short } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { tuningMix } from '../modules/tuning_mix.js'
import { fullEditor } from '../modules/panel.js'
import { filterPath } from '../model/filter_path.js'
import { controlJoins } from '../model/control_path.js'
import { responsePanel } from '../modules/filter/path.js'
import { menu } from '../fabric/controls.js'
import { shortcut } from '../workspace/path/links.js'
import { insertGap, modInsert } from '../workspace/insert_actions.js'
import { hasTaps, tapLabel, tapPicker } from '../workspace/mod_tap.js'
import { modPath, modTargets, targetName } from '../workspace/driver.js'
import { connectionRoutes } from '../modules/operators.js'
import { linkAmount, linkComparison } from './link_comparison.js'
import { deskColumns, deskSpace, setColumns } from '../workspace/desk/grid.js'
import { compactName, part, partName, get, editor, val } from '../workspace/context.js'
import { reveal, revealPart } from '../workspace/focus.js'
import { live } from '../workspace/live.js'
import { groupSolo } from '../workspace/listening.js'
import { browseChain } from '../workspace/scroll.js'
import { groupTargets, openGroup, open, inputPair, editInput } from '../workspace/navigation.js'

function button(title, paths, groups) {
  const { ids, fields } = groupTargets(paths)
  if (!ids.length) return null
  if (groups?.length > 1) {
    const choices = editorGroups(editor.session, groups, fields)
    if (choices.length > 1) return editorPicker(title, choices)
  }
  const label =
    ids.length +
    (ids.length === 1 ? ' editor' : ' editors') +
    (editor.session.kit && fields.size < new Set(paths).size ? ' here' : '')
  const same = () =>
    editor.view.together?.title === title && editor.view.together.paths.join() === paths.join()
  const name =
    'Open ' +
    label +
    ' together · ' +
    title +
    (editor.session.local ? ' · current pad and shared output' : '')
  return live(
    short(
      name,
      [symbol('pads'), span('', label)],
      () => {
        if (same() && !editor.view.drawingId) {
          back()
          return
        }
        openGroup(title, paths)
      },
      'key together-button'
    ),
    (n) => pressed(n, same() && !editor.view.drawingId)
  )
}

function refreshGroup() {
  const { view: v } = editor,
    a = v.together
  if (!a) return
  const pair = a.receiver && inputPair(a.receiver)
  if (a.receiver) {
    if (!pair) {
      if (get(a.receiver)) v.focus = a.receiver
      v.together = null
      return
    }
    a.paths = pair.paths
    a.title = pair.title
    a.links = pair.links
  }
  if (a.response) {
    // undoing a split removes its mixer, but leaves the filters in reach.
    if (!get(v.focus)) v.focus = a.ids?.find((id) => get(id)) || v.focus
    const id = editor.session.panelId(v.focus)
    const path = filterPath(editor.session.p, get(id), val)
    if (!path) {
      v.together = null
      return
    }
    a.paths = [...path.splits.map((m) => m.id + '.mix'), ...path.fields]
    a.path = path
  }
  const current = groupTargets(a.paths)
  const focused = editor.session.panelId(v.focus)
  if (pair && (!get(v.focus) || (a.ids?.includes(focused) && !current.ids.includes(focused))))
    v.focus = pair.target.id
  const reduced = !a.response && a.ids?.length > 1 && current.ids.length === 1
  if (reduced || !current.ids.includes(editor.session.panelId(v.focus))) {
    v.together = null
    return
  }
  Object.assign(a, current)
}

function back() {
  const { view: v } = editor
  if (!v.together) return
  const fromRoutes = v.together.from && v.together.from === v.follow.from && v.aux === 'Routes'
  const { focus, part, drawingId, width, height, pad } = v.together.previous
  v.together = null
  v.drawingId = drawingId ?? null
  v.focus = focus
  v.part = part
  const s = editor.session
  if (s.kit && !s.local && pad && s.pad !== pad && get(pad)?.kind === 'pad') {
    s.select(pad)
    v.event = s.eventFor(v.event)?.id
    editor.redraw.all()
  } else editor.redraw.editors()
  const editors = $('#editors')
  if (editors.clientWidth !== width || editors.clientHeight !== height) reveal(v.focus)
  revealPart()
  if (fromRoutes) {
    if (editor.dockMode === 'single' && editor.folded) {
      editor.folded = false
      editor.redraw.dock()
    }
    $('.link-header .together-button')?.focus({ preventScroll: true })
  }
}

function inputStrip(plug, { source, target, mode }) {
  const b = part(source.id)
  const strip = row('desk-items', shortcut(source, b))
  if (!mode.clock) {
    for (const [index, m] of modPath(source, plug).entries())
      strip.append(insertGap(b, index, m, source), shortcut(m, b))
    strip.append(modInsert(source, { plug }))
    if (hasTaps(source, plug)) strip.append(tapPicker(source, plug, true))
  }
  const key = plug.kind === 'wire' ? 'depth' : 'fm'
  strip.append(linkAmount(plug, key), shortcut(target, b), connectionRoutes(plug, key))

  const others = !mode.clock && modTargets(source).filter((m) => m !== plug)
  if (others.length) {
    const choices = () =>
      others.map((m) => {
        const item = cmd(targetName(m), () => editInput(m.id))
        if (hasTaps(source, m)) item.hint = tapLabel(m)
        return item
      })
    strip.append(menu('Also driven by ' + source.name, choices, '+' + others.length, 'key feed'))
  }
  return browseChain(strip)
}

function header(region) {
  const group = editor.view.together
  const backButton = short('Back to ' + editor.layout, '‹ ' + editor.layout, back)
  const input = group.receiver && inputPair(group.receiver)
  if (input?.mode) {
    const plug = get(group.receiver)
    region.append(
      backButton,
      span('desk-owner', part(input.source.id).name),
      inputStrip(plug, input),
      linkComparison(plug, input)
    )
    return
  }
  const strip = row('desk-items')
  const joins = input?.links && controlJoins(editor.session, input, group.ids)
  for (const [i, id] of group.ids.entries()) {
    const m = get(id)
    const b = part(id)
    const motion = modulators.includes(m.kind)
    const home = b && group.multi ? partName(b) : b?.name
    const owner = m.kind === 'pad' ? 'Kit' : motion ? 'Motion' : home || 'Shared'
    const name = owner === m.name ? owner : owner + ' · ' + m.name
    const join = joins?.[i - 1]
    if (join) strip.append(span('connector', join === '→' ? '›' : join))
    const label = motion || (input?.links && !group.multi) ? compactName(m) : name
    const jump = short('Show ' + name, label, () => open(id), 'node-button')
    jump.dataset.jump = id
    strip.append(jump)
  }
  region.append(backButton, span('desk-owner', group.title))
  const solo = groupSolo()
  if (solo) region.append(solo)
  region.append(browseChain(strip))
}

function groupEditor(m) {
  if (m.kind === 'pad') return kitStrip(m)
  return modulators.includes(m.kind) ? sourceEditor(m, true) : fullEditor(m)
}

function board() {
  const group = editor.view.together
  const initial = !group.pages
  group.pages ??= new Map()
  const n = div('board together')
  if (group.response) n.append(responsePanel(group.path))
  for (const id of group.ids) {
    const panel = groupEditor(get(id))
    if (initial && panel.showField) {
      const path = [...group.fields].find(
        (field) => editor.session.panelId(field.split('.')[0]) === id
      )
      if (path) {
        const [source, key] = path.split('.')
        if (source === id || !panel.querySelector('[data-control="' + path + '"]'))
          panel.showField(key, source, true)
      }
    }
    n.append(panel)
  }
  const mix =
    group.ids.every((id) => group.fields.has(id + '.pitch')) && tuningMix(group.ids.map(get))
  if (mix) n.append(mix)
  for (const setting of $$('[data-knob]', n)) {
    if (group.fields.has(setting.dataset.knob)) setting.classList.add('gathered')
  }
  const twoInputs =
    group.ids.length === 3 &&
    group.ids.slice(0, 2).every((id) => modulators.includes(get(id).kind)) &&
    !modulators.includes(get(group.ids[2]).kind)
  n.fit = () => {
    const { cols, rows } = deskSpace(n.parentNode)
    if (group.response) {
      const width = Math.min(cols, Math.max(2, group.path.filters.length))
      const span = Math.max(1, width - Number(!!group.path.splits.length))
      n.firstChild.style.gridColumn = 'span ' + span
      setColumns(n, width)
      return
    }
    const count = group.ids.length
    const width = n.parentNode.clientWidth
    const compact = Math.floor(width / 346)
    const columns = count <= 3 || group.links ? Math.max(cols, compact) : cols
    // At two across, stack the player and its movement beside the destination.
    const tall =
      (twoInputs || !!group.links) &&
      count === 3 &&
      columns === 2 &&
      n.parentNode.clientHeight >= 360
    n.classList.toggle('tall-target', tall)
    // linked controls and the tuning mixer reserve specific cells.
    const wrap = !tall && !group.links && !mix
    n.classList.toggle('wrapped', wrap)
    if (wrap) {
      setColumns(n, deskColumns({ cols: columns, rows }, count))
      return
    }
    const lead = !tall && group.links && count > columns && count % columns === 1 ? columns : 1
    n.firstElementChild.style.gridColumn = 'span ' + lead
    setColumns(n, Math.min(columns, count))
    if (mix) {
      const last = count % columns
      const cell = count > columns && last > 0
      mix.classList.toggle('mix-cell', cell)
      mix.style.gridColumn = cell ? 'span ' + (columns - last) : ''
      n.style.setProperty('--mix-rows', Math.ceil(count / columns))
    }
  }
  return n
}

export const together = { button, refreshGroup, header, board, back }
