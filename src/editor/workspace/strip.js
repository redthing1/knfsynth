import { $ } from '../fabric/elements.js'
import { address } from '../model/patch.js'
import { strip as S } from '../model/strip.js'
import { editor } from './context.js'
import { say, ask } from './messages.js'
import { setDock, follow } from './navigation.js'

// The regular strip stays intact while a capture borrows its space.
// Each side, pad and stroke has an independent working selection.
function stripState() {
  const { session: s, view: v } = editor
  const byScope = (v.strips ||= new Map())
  const id = s.active + '-' + s.pad + '-' + s.scope
  if (!byScope.has(id)) {
    const first = s.p.views?.find((view) => view.pad === s.pad)
    byScope.set(id, { paths: first?.fields.slice() || [], chosen: [], scroll: 0 })
  }
  return byScope.get(id)
}

function stripPaths() {
  const w = stripState()
  return w.record ? w.record.points.map((p) => p.path) : w.paths
}

function stripItems() {
  return S.collect(editor.session, stripPaths())
}

function captureMacro(fields) {
  const w = stripState()
  if (w.record) {
    setDock('Strip')
    say('Finish the current macro first')
    return
  }

  try {
    w.record = S.capture(editor.session, fields)
    setDock('Strip')
  } catch (e) {
    say(e.message)
  }
}

function captureBalance(stage) {
  const levels = stage.lanes.map((lane) => address(lane, 'level'))
  captureMacro(S.collect(editor.session, [...levels, address(stage, 'mix')]))
}

function refreshStrip() {
  if (editor.view.aux === 'Strip') return editor.redraw.dock()
  updateStripTab()
}

function updateStripTab() {
  const tab = $('#sources [aria-label="Strip"]')
  if (!tab) return
  const recording = !!stripState().record
  tab.toggleAttribute('data-capture', recording)
  tab.title = recording
    ? 'Macro · Q to add or remove a control'
    : 'Kept controls · ' + stripItems().length + ' · Q to keep a control'
}

function setKept(paths, scroll = 0) {
  const w = stripState()
  w.paths = [...new Set(paths)]
  w.chosen = w.chosen.filter((x) => w.paths.includes(x))
  w.scroll = scroll
  refreshStrip()
}

function keep(path) {
  const c = path && S.control(editor.session, path)
  const { record } = stripState()
  if (!c || (record && !S.eligible(c))) {
    say(record ? 'Point at a modulation target' : 'Point at a numeric control and press Q')
    return
  }

  const present = stripPaths().includes(path)
  if (record) {
    if (present) record.points = record.points.filter((p) => p.path !== path)
    else {
      record.points.push(...S.capture(editor.session, [c]).points)
      record.scroll = Infinity
    }
    refreshStrip()
  } else {
    const w = stripState()
    setKept(
      present ? w.paths.filter((id) => id !== path) : [...w.paths, path],
      present ? w.scroll : Infinity
    )
  }

  if (editor.view.aux !== 'Strip') {
    const added = record ? ' added to macro' : ' kept on Strip'
    say(c.m.name + ' · ' + c.d.name + (present ? ' removed' : added))
  }
}

function stripAction(path) {
  const c = S.control(editor.session, path)
  const { record } = stripState()
  if (!c || (record && !S.eligible(c))) return
  const present = stripPaths().includes(path)
  const name = record
    ? present
      ? 'Remove from macro'
      : 'Add to macro'
    : present
      ? 'Remove from Strip'
      : 'Keep on Strip'
  return { name, hint: 'Q', action: () => keep(path) }
}

function saveMacro(w) {
  const { session: s } = editor
  try {
    if (!S.changes(s, w.record).length) return say('Move a captured control first')
  } catch (e) {
    return say(e.message)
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
}

export {
  stripState,
  stripPaths,
  stripItems,
  setKept,
  keep,
  stripAction,
  captureMacro,
  captureBalance,
  saveMacro,
  updateStripTab,
  refreshStrip
}
