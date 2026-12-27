import { defs } from '../../knf/patch/catalog.js'
import { menu, knob as controlKnob, number as controlNumber } from '../fabric/controls.js'
import {
  div,
  row,
  head,
  panel,
  span,
  gap,
  pressed,
  $,
  icon,
  short,
  cmd
} from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { address, title, constituents } from '../model/patch.js'
import { strip as patchStrip } from '../model/strip.js'
import { get, tint, editor } from '../workspace/context.js'
import { knob, number } from '../workspace/controls.js'
import { live } from '../workspace/live.js'
import { say, ask } from '../workspace/messages.js'
import { open, setView, follow, setDock } from '../workspace/navigation.js'
import { read } from '../workspace/readout.js'
import { together } from './together.js'

// A strip holds references. It has no DSP and it owns no parameter values.
const S = patchStrip
function state() {
  const { session: s, view: v } = editor
  const byScope = (v.strips ||= new Map())
  const id = s.active + '-' + s.pad + '-' + s.scope
  if (!byScope.has(id)) {
    const first = s.p.views?.find((view) => view.pad === s.pad)
    byScope.set(id, { paths: first?.fields.slice() || [], chosen: [], scroll: 0 })
  }
  return byScope.get(id)
}

function items() {
  return S.collect(editor.session, state().paths)
}

function redraw() {
  if (editor.view.aux === 'Strip') return editor.redraw.dock()
  updateStripTab()
}

function updateStripTab() {
  const tab = $('#sources [aria-label="Strip"]')
  if (tab) tab.title = 'Kept controls · ' + items().length + ' · Q to keep a control'
}

function write(paths, scroll = 0) {
  const w = state()
  w.paths = [...new Set(paths)]
  w.chosen = w.chosen.filter((x) => w.paths.includes(x))
  w.record = null
  w.scroll = scroll
  redraw()
}

function keep(path) {
  const c = path && S.control(editor.session, path)
  if (!c) {
    say('Point at a numeric control and press Q')
    return
  }
  const w = state(),
    present = w.paths.includes(path)
  write(
    present ? w.paths.filter((id) => id !== path) : [...w.paths, path],
    present ? w.scroll : 100000
  )
  if (editor.view.aux !== 'Strip')
    say(c.m.name + ' · ' + c.d.name + (present ? ' removed' : ' kept on Strip'))
}

function stripAction(path) {
  if (!S.control(editor.session, path)) return
  const present = state().paths.includes(path)
  return {
    name: present ? 'Remove from Strip' : 'Keep on Strip',
    hint: 'Q',
    action: () => keep(path)
  }
}

function keepButton(m, k) {
  const path = address(m, k)
  if (!S.control(editor.session, path)) return null
  const b = short('Keep control on Strip · Q', 'Keep', () => {
    keep(path)
    editor.redraw.dock()
  })
  return pressed(b, state().paths.includes(path))
}

function addMenu() {
  const m = get(editor.view.focus)
  if (!m) return []
  const fields = Object.entries(defs[m.kind])
    .map(([k]) => S.control(editor.session, address(m, k)))
    .filter(Boolean)
  const w = state()
  return fields.map((c) =>
    cmd((w.paths.includes(c.path) ? 'Remove ' : '') + c.m.name + ' · ' + c.d.name, () =>
      keep(c.path)
    )
  )
}

function show(c) {
  if (c.m.kind === 'route') follow({ to: c.m.to, key: c.m.key })
  else if (c.m.kind === 'part' || (c.m.kind === 'pad' && c.key === 'altMax')) {
    editor.view.rangeKey = c.key.startsWith('key')
    const b = c.m.kind === 'part' ? c.m : editor.session.group[0]
    editor.view.focus = editor.session.editorFor(b)
    if (editor.layout === 'Ranges') editor.redraw.editors()
    else setView('Ranges')
  } else if (c.m.kind === 'pad') setDock('Kit')
  else open(c.m.id, true)
}

function recall(view) {
  state().chosen = []
  write(view.fields)
}

function views() {
  const { session: s } = editor,
    w = state()
  const saved = s.p.views?.filter((v) => v.pad === s.pad) || []
  const a = saved.map((v) => cmd(v.name, () => recall(v)))
  if (items().length) {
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
    a.push(cmd('Clear strip', () => write([])))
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
  const w = state(),
    matches = S.matching(editor.session, c).map((c) => c.path)
  if (link) w.chosen = matches
  write([...w.paths, ...matches])
}

function actions(c) {
  const w = state()
  const a = [cmd('Open ' + c.m.name, () => show(c))]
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
    write(paths, w.scroll)
  }
  const i = w.paths.indexOf(c.path)
  if (i) a.push(cmd('Move left', () => move(i, i - 1)))
  if (i < w.paths.length - 1) a.push(cmd('Move right', () => move(i, i + 1)))
  a.push(cmd('Release ' + c.d.name, () => keep(c.path)))
  return a
}

function choose(c, matches) {
  const w = state()
  if (!matches.some((d) => w.chosen.includes(d.path))) w.chosen = []
  const pos = w.chosen.indexOf(c.path)
  if (pos < 0) w.chosen.push(c.path)
  else w.chosen.splice(pos, 1)
  redraw()
}

function card(c, group) {
  const { session: s } = editor,
    w = state(),
    { m, key, path, owner, d } = c
  const source = m.kind === 'route' ? get(m.from) : null
  const target = source ? get(m.to) : m
  const cap = source ? source.name + ' → ' + title(s.p, target, m.key) : title(s.p, m, key)
  const origin = owner ? owner.name : source ? target.name : m.name
  const label =
    owner && constituents(owner).filter((n) => n.kind === m.kind).length > 1 ? m.name : origin
  const go = short('Go to ' + cap, label, () => show(c), 'flat origin')
  const match = S.matching(s, c)
  const active = w.chosen.includes(path)
  const mark = match.some((x) => group.has(x.path) && x.path !== path)
    ? pressed(
        icon('Trim ' + cap + ' together', 'links', () => choose(c, match), 'icon trim-mark'),
        active
      )
    : null
  const bar = head(
    'motion-header',
    go,
    gap(),
    mark,
    menu(cap + ' on Strip', () => actions(c), '', 'plain')
  )
  const card = panel(
    'strip-card',
    bar,
    knob(m, key, source ? source.name : m.kind === 'macro' ? 'Value' : d.name),
    number(m, key)
  )
  card.dataset.path = path
  if (source) tint(card, source)
  card.classList.toggle('linked', active)
  live(card, (n) => {
    const point = w.record?.points.find((x) => x.path === path)
    n.classList.toggle('uncaptured', !!w.record && !point)
    n.classList.toggle('changed', !!point && Math.abs(point.start - s.val(m, key)) > 1e-10)
  })
  return card
}

function trimBlock(fields) {
  const w = state()
  const exit = icon('End group edit', 'close', () => {
    w.chosen = []
    redraw()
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
    controlKnob(p, { caption: fields[0].d.name }),
    controlNumber(p)
  )
}

function macroButtons(fields) {
  const { session: s } = editor,
    w = state()
  if (!w.record) {
    const arm = short(
      'Capture the current positions. Then move controls on this strip and save a macro.',
      'Start macro',
      () => {
        try {
          w.record = S.capture(s, fields)
          redraw()
        } catch (e) {
          say(e.message)
        }
      }
    )
    arm.disabled = !fields.some(S.eligible)
    return arm
  }
  const done = live(
    short('Create a macro from the changes', 'Save macro', () => {
      try {
        if (!S.changes(s, w.record).length) {
          say('Move a captured control first')
          return
        }
        ask('Macro name', '', (name) => {
          try {
            const m = S.makeMacro(s, w.record, name)
            w.record = null
            follow({ from: m.id })
          } catch (e) {
            say(e.message)
          }
        })
      } catch (e) {
        say(e.message)
      }
    }),
    (n) => {
      try {
        n.textContent = 'Save × ' + S.changes(s, w.record).length
      } catch {
        n.textContent = 'Check'
      }
    }
  )
  const cancel = icon('End capture and keep the edits', 'close', () => {
    w.record = null
    redraw()
  })
  return row('macro-buttons', done, cancel)
}

function strip() {
  const { session: s } = editor,
    w = state(),
    fields = items()
  const paths = new Set(fields.map((c) => c.path))
  const selected = S.collect(
    s,
    w.chosen.filter((path) => paths.has(path))
  )
  const match = selected.length ? new Set(S.matching(s, selected[0]).map((c) => c.path)) : null
  const chosen = selected.filter((c) => match.has(c.path))
  const saved = s.p.views?.find(
    (view) => view.pad === s.pad && view.fields.join() === w.paths.join()
  )
  const recall = menu('Recall or store a strip', views, saved?.name || 'Kept', 'flat strip-name')
  recall.append(symbol('down'))
  recall.disabled = !views().length
  const add = menu('Pick a control on the selected module', addMenu, '+ Control')
  const editors = together.button(
    saved?.name || 'Strip',
    fields.map((c) => (c.m.kind === 'route' ? c.m.to + '.' + c.m.key : c.path))
  )
  const bar = panel(
    'strip-actions',
    head(
      'motion-header',
      recall,
      gap(),
      icon('Clear strip', 'close', () => write([]))
    ),
    div('strip-buttons', editors, add, macroButtons(fields))
  )
  const rail = div('strip-rail', ...fields.map((c) => card(c, paths)))
  if (!fields.length) rail.append(span('quiet', 'Point at a control and press Q to keep it here.'))
  const tray = div('strip', bar, chosen.length ? trimBlock(chosen) : null, rail)
  requestAnimationFrame(() => {
    if (rail.isConnected) {
      rail.scrollLeft = w.scroll
      rail.onscroll = () => {
        w.scroll = rail.scrollLeft
      }
    }
  })
  return tray
}

export { strip, stripAction, keep, keepButton, updateStripTab, redraw as refreshStrip }
