import { menu, knob as controlKnob, number as controlNumber } from '../fabric/controls.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { div, head, panel, span, gap, pressed, icon, short, cmd } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { offered } from '../model/assignment.js'
import { address, title, constituents } from '../model/patch.js'
import { strip as S } from '../model/strip.js'
import { get, getSource, tint, editor, compactName } from '../workspace/context.js'
import { dialValue } from '../workspace/controls.js'
import { live } from '../workspace/live.js'
import { say, ask } from '../workspace/messages.js'
import { openControl } from '../workspace/navigation.js'
import { read, scopeMark } from '../workspace/readout.js'
import { rememberScroll } from '../workspace/scroll.js'
import {
  stripState,
  stripPaths,
  stripItems,
  setKept,
  keep,
  stripAction,
  captureMacro,
  refreshStrip
} from '../workspace/strip.js'
import { pathButtons, tracePath } from './macro_path.js'
import { together } from './together.js'

function keepButton(m, k) {
  const path = address(m, k)
  const item = stripAction(path)
  if (!item) return null
  const b = short(item.name + ' · Q', stripState().record ? 'Macro' : 'Keep', () => {
    item.action()
    editor.redraw.dock()
  })
  return pressed(b, stripPaths().includes(path))
}

function addMenu() {
  const m = get(editor.view.focus)
  if (!m) return []
  const current = stripPaths()
  return offered(editor.session, m)
    .map((k) => S.control(editor.session, address(m, k)))
    .filter((c) => c && (!stripState().record || S.eligible(c)))
    .map((c) =>
      cmd((current.includes(c.path) ? 'Remove ' : '') + c.m.name + ' · ' + c.d.name, () =>
        keep(c.path)
      )
    )
}

function recall(view) {
  stripState().chosen = []
  setKept(view.fields)
}

function views() {
  const { session: s } = editor,
    w = stripState()
  const saved = s.p.views?.filter((v) => v.pad === s.pad) || []
  const a = saved.map((v) => cmd(v.name, () => recall(v)))
  if (stripItems().length) {
    a.push(
      cmd('Store strip…', () =>
        ask('Strip name', '', (name) => {
          try {
            S.store(s, name, w.paths)
            say(name + ' stored in this patch')
          } catch (e) {
            say(e.message)
          }
        })
      )
    )
    a.push(cmd('Clear strip', () => setKept([])))
  }
  const match = saved.find((v) => v.fields.join() === w.paths.join())
  if (match)
    a.push(
      cmd('Forget ' + match.name, () =>
        s.edit('Forget strip', (p) => p.views.splice(p.views.indexOf(match), 1))
      )
    )
  return a
}

function gather(c, link) {
  const w = stripState(),
    matches = S.matching(editor.session, c).map((c) => c.path)
  if (link) w.chosen = matches
  setKept([...w.paths, ...matches])
}

function actions(c) {
  const w = stripState()
  const a = [cmd('Open ' + c.m.name, () => openControl(c.m, c.key))]
  const group = S.matching(editor.session, c)
  if (group.length > 1) {
    const name = group.length + ' × ' + c.d.name
    a.push(
      cmd('Gather ' + name, () => gather(c, false)),
      cmd('Trim ' + name, () => gather(c, true))
    )
  }
  function move(i, j) {
    const paths = w.paths.slice()
    paths.splice(i, 1)
    paths.splice(j, 0, c.path)
    setKept(paths, w.scroll)
  }
  const i = w.paths.indexOf(c.path)
  if (i) a.push(cmd('Move left', () => move(i, i - 1)))
  if (i < w.paths.length - 1) a.push(cmd('Move right', () => move(i, i + 1)))
  a.push(cmd('Release ' + c.d.name, () => keep(c.path)))
  return a
}

function choose(c, matches) {
  const w = stripState()
  if (!matches.some((d) => w.chosen.includes(d.path))) w.chosen = []
  const pos = w.chosen.indexOf(c.path)
  if (pos < 0) w.chosen.push(c.path)
  else w.chosen.splice(pos, 1)
  refreshStrip()
}

function card(c, bar) {
  const { m, key, d, path } = c
  const source = m.kind === 'route' ? getSource(m.from) : null
  const targets = m.kind === 'macro' ? S.macroTargets(editor.session, m) : null
  const label =
    m.kind === 'feed' ? '→ ' + get(m.to).name : source?.name || targets?.caption || d.name
  const dial = dialValue(m, key, label)
  if (targets?.hint) {
    const control = dial.firstChild
    control.title = targets.hint
    control.setAttribute('aria-description', targets.hint)
  }
  const tile = panel('strip-card', bar, dial)
  tile.dataset.path = path
  if (source) tint(tile, source)
  return tile
}

// compare layers by part, or follow one layer down to its modules.
function origins(fields) {
  const owners = new Set(fields.map((c) => c.owner).filter(Boolean))
  return (c, cap) => {
    const { m, owner } = c
    const target = m.kind === 'route' ? get(m.to) : m
    let label = target.name
    if (target.kind === 'wire') label = compactName(target)
    else if (m.kind === 'feed') label = owner.name
    else if (owner && owners.size > 1 && !target.lanes && target.kind !== 'lane') {
      const other = constituents(owner).some((n) => n !== target && n.kind === target.kind)
      if (!other) label = owner.name
    }
    return short('Go to ' + cap, label, () => openControl(m, c.key), 'flat origin')
  }
}

function workingCard(c, group, origin) {
  const { session: s } = editor
  const { m, key, path } = c
  const cap = title(s.p, m, key)
  const go = origin(c, cap)
  const active = stripState().chosen.includes(path)
  const match = S.matching(s, c)
  const mark = match.some((x) => group.has(x.path) && x.path !== path)
    ? pressed(
        icon('Trim ' + cap + ' together', 'links', () => choose(c, match), 'icon trim-mark'),
        active
      )
    : null
  const name = cap + ' on Strip'
  const bar = head(
    'motion-header strip-tools',
    go,
    gap(),
    scopeMark(m),
    mark,
    menu(name, () => actions(c), '', 'plain')
  )
  onContext(bar, (_, point) => openCommands(go, name, actions(c), point))
  const tile = card(c, bar)
  tile.classList.toggle('linked', active)
  return tile
}

// group neighbours only. a stored strip also records the order in which
// controls should be reached, even across several visits to one module.
function workingStrip(fields, group) {
  const origin = origins(fields)
  const runs = []
  let i = 0
  while (i < fields.length) {
    const first = fields[i]
    const cards = []
    while (fields[i]?.m === first.m) {
      cards.push(workingCard(fields[i], group, origin))
      i++
    }
    if (cards.length === 1) {
      runs.push(cards[0])
      continue
    }

    const go = origin(first, title(editor.session.p, first.m))
    const bar = head('motion-header', span('strip-owner', go, scopeMark(first.m)))
    runs.push(panel('strip-module', bar, div('strip-values', cards)))
  }
  return runs
}

function captureCard(field, origin, marked) {
  const { point, c } = field
  const { session: s } = editor
  if (!c)
    return panel(
      'strip-card',
      head('motion-header', point.name),
      span('quiet', 'Unavailable'),
      gap()
    )

  const { m, key } = c
  const cap = title(s.p, m, key)
  const go = origin(c, cap)
  const value = s.param(m, key).compact(point.start)
  const reset = short(
    'Return ' + cap + ' to ' + value,
    value,
    () => s.update(m, key, point.start),
    'flat start-value'
  )
  reset.prepend(symbol('reset'))
  const remove = icon('Exclude ' + cap + ' from macro', 'close', () => keep(c.path))
  const tile = card(c, head('motion-header', go, gap(), reset, remove))
  if (marked) {
    tracePath(tile, field)
    return tile
  }
  return live(tile, (n) =>
    n.classList.toggle('changed', Math.abs(point.start - s.val(m, key)) > 1e-10)
  )
}

function trimBlock(fields) {
  const w = stripState()
  const exit = icon('End group edit', 'close', () => {
    w.chosen = []
    refreshStrip()
  })
  const h = head('motion-header', 'Trim × ' + fields.length, gap(), exit)
  if (fields.length < 2)
    return panel(
      'strip-card inset',
      h,
      short('Include matching controls', 'Gather all', () => gather(fields[0], true))
    )
  const p = S.trim(editor.session, fields, read)
  return panel(
    'strip-card inset trim-card',
    h,
    controlKnob(p, { face: 'ivory', caption: fields[0].d.name }),
    controlNumber(p)
  )
}

function captureButtons(w, fields) {
  const missing = fields.filter((f) => !f.c)
  if (missing.length) {
    const names = missing.map((f) => f.point.name).join(', ')
    return short(
      'Skip unavailable controls · ' + names,
      'Skip ' + missing.length + ' missing',
      () => {
        w.record.points = fields.filter((f) => f.c).map((f) => f.point)
        refreshStrip()
      }
    )
  }
  return pathButtons(w, fields)
}

function captureBar(w, fields, add) {
  const cancel = icon('End capture and keep the edits', 'close', () => {
    w.record = null
    refreshStrip()
  })
  const count = w.record.stops.length
  return panel(
    'strip-actions',
    head('motion-header', count ? count + ' marked' : 'Learning', gap(), cancel),
    div('strip-buttons', add, captureButtons(w, fields))
  )
}

function workingBar(fields, add) {
  const { session: s } = editor,
    w = stripState()
  const saved = s.p.views?.find(
    (view) => view.pad === s.pad && view.fields.join() === w.paths.join()
  )
  const recall = menu('Recall or store a strip', views, saved?.name || 'Kept', 'flat strip-name')
  recall.append(symbol('down'))
  recall.disabled = !views().length
  const arm = short('Make a macro from your next edits', 'Learn macro', () => captureMacro(fields))
  const editors = together.button(
    saved?.name || 'Strip',
    fields.map((c) => (c.m.kind === 'route' ? c.m.to + '.' + c.m.key : c.path))
  )
  return panel(
    'strip-actions',
    head(
      'motion-header',
      recall,
      gap(),
      icon('Clear strip', 'close', () => setKept([]))
    ),
    div('strip-buttons', editors, add, arm)
  )
}

function groupTrim(group) {
  const s = editor.session
  const selected = S.collect(
    s,
    stripState().chosen.filter((path) => group.has(path))
  )
  if (!selected.length) return null
  const match = new Set(S.matching(s, selected[0]).map((c) => c.path))
  return trimBlock(selected.filter((c) => match.has(c.path)))
}

// neighbours from one module share their header and have no gap.
// when expanded every control gets its own label and a grid cell.
function stripLayout(rail, height, gap) {
  const width = rail.offsetWidth
  const card = parseFloat(getComputedStyle(rail).getPropertyValue('--card-min'))
  if (!width || !card) return

  const count = rail.querySelectorAll('.strip-card').length
  const single = count * card + (rail.childElementCount - 1) * gap
  if (single <= width) return { height }

  const across = Math.max(1, Math.floor((width + gap) / (card + gap)))
  const rows = Math.ceil(count / across)
  return { height: rows * (height + gap) - gap, columns: Math.ceil(count / rows) }
}

function strip() {
  const w = stripState(),
    current = w.record || w
  const add = menu('Pick a control on the selected module', addMenu, '+ Control')
  const rail = div('strip-rail')
  const tray = div('strip')
  if (w.record) {
    tray.classList.add('learning')
    const fields = w.record.points.map((point) => ({ point, c: S.captured(editor.session, point) }))
    tray.append(captureBar(w, fields, add))
    const origin = origins(fields.map((f) => f.c).filter(Boolean))
    rail.append(...fields.map((f) => captureCard(f, origin, w.record.stops.length)))
  } else {
    const fields = stripItems()
    const group = new Set(fields.map((c) => c.path))
    tray.append(workingBar(fields, add))
    const trim = groupTrim(group)
    if (trim) tray.append(trim)
    rail.append(...workingStrip(fields, group))
  }
  if (!rail.childElementCount)
    rail.append(
      span(
        'quiet',
        w.record ? 'Drag a control or a point on a graph' : 'Keep a control here with Q or its menu'
      )
    )
  tray.append(rail)
  tray.dockLayout = (height, gap) => stripLayout(rail, height, gap)
  requestAnimationFrame(() => {
    if (rail.isConnected) rememberScroll(rail, current, 'scroll')
  })
  return tray
}

export { strip, keepButton }
