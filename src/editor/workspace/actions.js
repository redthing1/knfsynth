import { openMenu } from '../fabric/input.js'
import { branch as patchBranch } from '../model/branch.js'
import {
  addPart as patchAddPart,
  remove,
  addSource as patchAddSource,
  insert,
  canFeed,
  clean,
  addMod as patchAddMod,
  publish
} from '../model/compose.js'
import { constituents, unique, copy } from '../model/patch.js'
import { repeat } from '../model/repeat.js'
import { collect } from '../model/transfer.js'
import { openBank } from '../modules/bank.js'
import { glyph } from '../modules/modules.js'
import { follow, setDock, lower } from '../panels/modulation.js'
import { draw } from './app.js'
import { cmd, get, part, say, ask, refresh, $, icon, live, pressed } from './base.js'
import { borrow } from './borrow.js'
import { editor, clipboard } from './context.js'
import {
  toggleMap,
  selected as viewSelected,
  reveal,
  workspace,
  context,
  setView,
  revealPart
} from './layout.js'
import { monitorLabel } from './toolbar.js'
import {
  modulators,
  synths,
  labels,
  effects,
  canDrive,
  defs,
  fields,
  shapes,
  limits
} from '../../knf/patch/catalog.js'

function openPart(b) {
  // A part already has a lane in Time. An explicit module jump may
  // leave the timeline, but a click on the surrounding row stays here.
  const { session: s, view: v, layout } = editor
  if (b && layout === 'Time' && !v.bankId && !v.together) {
    toggleMap(false)
    v.focus = s.editorFor(b)
    viewSelected()
    reveal(v.focus)
  } else open(s.editorFor(b))
}

function open(id, detail = false) {
  toggleMap(false)
  const m = get(id)
  if (!m) return
  const s = editor.session,
    v = editor.view,
    b = part(id)
  if (m.kind === 'macro' || m.kind === 'input') {
    follow({ from: id })
    return
  }
  if (m.kind === 'repeat') {
    v.rule = id
    setDock('Repeat')
    return
  }
  if (modulators.includes(m.kind)) {
    v.aux = 'Motion'
    v.firstMod = id
    v.fold = false
    lower()
    reveal(id)
    return
  }
  if (b && s.pad !== b.pad) selectPad(b.pad, '')
  if (v.bankId) {
    if (m.kind === 'bank' && !detail) return openBank(m)
    v.bankId = null
  }
  if (v.together) {
    if (v.together.ids.includes(id)) {
      v.focus = id
      v.part = b?.id || 'bus'
      if (!$('.together')) workspace()
      viewSelected()
      reveal(id)
      return
    }
    v.together = null
  }
  v.focus = id
  v.part = b?.id || 'bus'
  const here = $('#editors [data-module="' + id + '"]')
  if (here?.getClientRects().length && (!detail || v.detail.has(id) || editor.layout === 'Desk')) {
    if (editor.layout === 'Desk') context()
    viewSelected()
    reveal(id)
    return
  }
  v.collapsed.delete(v.part)
  if (editor.layout === 'Time' && m.kind !== 'amp') setView('Desk')
  if (detail) v.detail.add(id)
  workspace()
  reveal(id)
}

function highlight(id) {
  if (id === editor.view.focus) return
  editor.view.focus = id
  if (!editor.view.together && editor.layout === 'Desk') context()
  viewSelected()
  revealPart()
}

function selectPad(pad, scope = '') {
  toggleMap(false)
  const s = editor.session,
    v = editor.view,
    changed = pad !== s.pad
  s.select(pad, scope)
  if (changed) {
    listen('')
    v.focus = s.editorFor()
    v.together = null
    if (v.bankId) v.bankId = get(v.focus)?.kind === 'bank' ? v.focus : null
    v.kept = []
    v.slots = []
    if (get(v.event)?.pad !== pad) v.event = s.p.seq.events.find((e) => e.pad === pad)?.id
    if (v.aux === 'Routes') v.follow = {}
  }
  draw()
  if (changed) reveal(v.focus)
}

function setSolo(id) {
  const s = editor.session
  s.solo = s.solo === id ? '' : id
  editor.audio.solo(s.solo)
  listen('')
}
// The headphones override the monitor, never the solo underneath it.
let endTap
function monitor(id, band = '') {
  const s = editor.session
  s.monitor = id
  s.band = id ? band : ''
  editor.audio.listen(id, s.band)
  monitorLabel()
  refresh()
}

function listen(id, band = '') {
  endTap?.()
  monitor(id === editor.session.monitor && band === editor.session.band ? '' : id, band)
}

function pressTap(e, id, band) {
  if (e.button !== 0 || !e.isPrimary) return
  endTap?.()
  const { session: s } = editor,
    old = s.monitor,
    oldBand = s.band,
    button = e.currentTarget
  const chosen = id === old && band === oldBand
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  endTap = (event) => {
    if (event?.pointerId != null && event.pointerId !== e.pointerId) return
    controller.abort()
    endTap = null
    if (editor.session !== s) return
    const click =
      event?.type === 'pointerup' &&
      event.timeStamp - e.timeStamp < 240 &&
      button.contains(document.elementFromPoint(event.clientX, event.clientY))
    if (!click) monitor(old, oldBand)
    else if (chosen) monitor('')
  }
  for (const name of ['pointerup', 'pointercancel']) window.addEventListener(name, endTap, options)
  window.addEventListener('blur', endTap, { signal: controller.signal })
  button.addEventListener('lostpointercapture', endTap, options)
  button.setPointerCapture(e.pointerId)
  monitor(id, band)
}

function tapName(m, band) {
  if (band === 'high') return 'High harmonics'
  if (band === 'group') return 'Partial group'
  if (m.kind === 'amp') return 'Echo input'
  if (m.kind === 'echo') return 'Echo return'
  return m.name
}

function tap(m, band = '') {
  const name = tapName(m, band)
  const el = icon(
    'Listen to ' + name + ' alone',
    glyph('headphones'),
    (e) => {
      if (e.detail === 0) listen(m.id, band) // keyboard and assistive activation
    },
    'icon monitor'
  )
  el.title += ' · Hold to audition, click to keep'
  el.addEventListener('pointerdown', (e) => pressTap(e, m.id, band))
  el.dataset.tap = m.id
  el.dataset.band = band
  return live(el, (n) =>
    pressed(n, editor.session.monitor === m.id && editor.session.band === band)
  )
}

function pin(id) {
  const v = editor.view
  if (v.kept.includes(id)) v.kept.splice(v.kept.indexOf(id), 1)
  else {
    v.kept.push(id)
    // A pin made in the extra columns stays reachable after narrowing.
    if (editor.layout === 'Desk' && !v.slots.includes(id)) v.slots.push(id)
  }
  if (editor.layout === 'Desk' && !v.together) context()
  viewSelected()
}

function zoomModule(m) {
  const v = editor.view
  if (v.detail.has(m.id)) v.detail.delete(m.id)
  else v.detail.add(m.id)
  v.focus = m.id
  workspace()
  reveal(m.id)
}

function addPart(kind, bundle = null, share = false) {
  const s = editor.session
  const b = bundle
    ? s.pasteParts(bundle, share)
    : s.edit('Add part', (p) => s.localize(patchAddPart(p, kind, '', s.pad), s.pad))
  open(b.sources[0].id)
}

function partMenu() {
  const list = synths.map((kind) => cmd(labels[kind], () => addPart(kind)))
  if (clipboard.part?.part)
    list.unshift(cmd('Paste ' + clipboard.part.part.name, () => addPart(null, clipboard.part)))
  list.push(cmd('Borrow parts…', () => borrow(false, (data) => addPart(null, data))))
  return scoped(list)
}

function scoped(items, local = true) {
  const { session: s } = editor
  if (!s.local) return items
  const suffix = local
    ? ' · ' + (s.scope === 'A' ? s.padData.main : s.padData.alt)
    : ' · both strokes'
  return items.map((item) => ({ ...item, name: item.name + suffix }))
}

function doCopy(b) {
  clipboard.part = collect(editor.session.p, b)
  say(b.name + ' copied · paste it from + Part')
}

function removePart(b) {
  if (editor.session.group.length <= 1) return
  editor.session.edit('Remove ' + b.name, (p) => remove(p, b))
}

function rename(m) {
  ask('Name', m.name, (name) =>
    editor.session.edit('Rename', (p) => {
      const b = part(m.id)
      const siblings = m.kind === 'part' ? p.parts : b ? constituents(b) : p.mods
      m.name = unique(
        siblings.filter((x) => x !== m),
        name
      )
    })
  )
}

function move(a, m, by) {
  const i = a.indexOf(m),
    j = i + by
  if (i < 0 || j < 0 || j >= a.length) return
  editor.session.edit('Move ' + m.name, () => {
    a.splice(i, 1)
    a.splice(j, 0, m)
  })
  if (m.kind !== 'part') open(m.id)
}

function changeOrder(a, m) {
  const i = a.indexOf(m),
    items = []
  if (i > 0) items.push(cmd('Move earlier', () => move(a, m, -1)))
  if (i < a.length - 1) items.push(cmd('Move later', () => move(a, m, 1)))
  return items
}

function partActions(b) {
  return [
    cmd('Rename', () => rename(b)),
    cmd(b.rule ? 'Edit ' + get(b.rule).name : 'Repeat ' + b.name, () =>
      b.rule ? open(b.rule) : addMod('repeat', null, b)
    ),
    cmd('Copy part', () => doCopy(b)),
    cmd('Duplicate · independent', () => addPart(null, collect(editor.session.p, b, true))),
    cmd('Duplicate · share modulation', () =>
      addPart(null, collect(editor.session.p, b, true), true)
    ),
    ...(!editor.session.kit ? changeOrder(editor.session.p.parts, b) : []),
    ...(editor.session.group.length > 1 ? [cmd('Remove part', () => removePart(b))] : [])
  ]
}

function addSource(b, kind, target, mode = 0) {
  const a = editor.session.edit('Add source', (p) =>
    editor.session.localize(
      patchAddSource(
        p,
        b,
        kind,
        target
          ? { link: mode, ratio: mode === 2 ? 0.5 : 2, shape: 0, depth: mode === 2 ? 100 : 24 }
          : {},
        target
      ),
      b.pad
    )
  )
  open(a.id, true)
}

function addInsert(b, kind) {
  const m = editor.session.edit('Add ' + labels[kind], (p) =>
    editor.session.localize(insert(p, b, kind), b?.pad)
  )
  open(m.id)
}

const addFx = (b) => {
  const items = effects.map((k) => cmd(labels[k], () => addInsert(b, k)))
  return b ? scoped(items) : items
}

function addSound(b) {
  return scoped([
    ...synths.map((k) => cmd(labels[k] + ' · mix in', () => addSource(b, k))),
    ...b.sources
      .filter(canDrive)
      .flatMap((m) =>
        ['PM', 'FM', 'Sync', 'Ring'].map((t, i) =>
          cmd(t + ' → ' + m.name, () => addSource(b, 'osc', m, i))
        )
      )
  ])
}

function feed(m) {
  const b = part(m.id)
  const list = []
  if (m.to)
    list.push(
      cmd('Mix only', () =>
        editor.session.edit('Disconnect oscillator', () => {
          m.to = ''
          if (!m.level) m.level = 65
        })
      )
    )
  for (const t of b.sources.filter((t) => canFeed(b, m, t))) {
    for (const [i, name] of defs.osc.link.options.entries()) {
      list.push(
        cmd(name + ' → ' + t.name, () =>
          editor.session.edit('Connect oscillator', () => {
            m.to = t.id
            m.link = i
            if (i === 2) m.depth = 100
            else if (!m.depth) m.depth = 25
          })
        )
      )
    }
  }
  return scoped(list, false)
}

function switchType(m, type) {
  if (m.kind === type) return
  editor.session.swapModule(m, type)
  const n = Object.values(m.variants || {}).reduce((a, x) => a + (x.parked || []).length, 0)
  if (n)
    say(n + ' incompatible ' + (n === 1 ? 'route' : 'routes') + ' kept with the previous engine')
}

function branch(m, split) {
  const b = part(m.id),
    s = editor.session,
    phases = {}
  try {
    if (s.monitor) listen('')
    const id = s.edit(
      split ? 'Split harmonics' : 'Separate part',
      (p) => {
        if (split) return patchBranch.split(p, b, m, phases).id
        patchBranch.separate(p, b, m)
        return m.id
      },
      { phases }
    )
    open(id, true)
    if (!split && s.solo === b.id) setSolo(b.id)
  } catch (e) {
    say(e.message)
  }
}

function moduleActions(m) {
  const s = editor.session,
    b = part(m.id),
    ms = b?.sources
  const list = [cmd('Rename', () => rename(m)), cmd('Listen · ' + tapName(m), () => listen(m.id))]
  if (m.kind === 'wave') list.push(cmd('Listen · high harmonics', () => listen(m.id, 'high')))
  if (m.kind === 'bank')
    list.push(
      cmd('Edit partials', () => openBank(m)),
      cmd('Listen · partial group', () => listen(m.id, 'group'))
    )
  if (synths.includes(m.kind)) {
    const options = patchBranch.available(s.p, b, m)
    if (options.split) list.push(cmd('Split highs into a new source', () => branch(m, true)))
    if (options.move) {
      const caution = options.nonlinear.length ? ' · separate ' + options.nonlinear.join(', ') : ''
      list.push(cmd('Give ' + m.name + ' its own part' + caution, () => branch(m, false)))
    }
    if (canDrive(m))
      list.push(
        ...['Phase mod', 'Linear FM', 'Sync', 'Ring mod'].map((name, i) =>
          cmd('Add ' + name + ' input', () => addSource(b, 'osc', m, i))
        )
      )
    list.push(...changeOrder(ms, m))
  }
  if (effects.includes(m.kind)) {
    list.push(...changeOrder(b?.fx || s.p.bus, m))
    const target = b ? null : s.recentPart
    list.push(
      cmd(b ? 'Move to shared output' : 'Move to ' + target.name, () => {
        s.edit('Move insert', (p) => {
          const group = b?.fx || p.bus
          group.splice(group.indexOf(m), 1)
          ;(target?.fx || p.bus).push(m)
          clean(p)
        })
        open(m.id)
      })
    )
  }
  if (b) list.push(cmd('Copy ' + b.name + ' part', () => doCopy(b)))
  if (!['echo', 'amp'].includes(m.kind) && (!ms?.includes(m) || ms.length > 1))
    list.push(cmd('Remove ' + m.name, () => s.edit('Remove ' + m.name, (p) => remove(p, m))))
  return list
}

function selectStroke(scope) {
  selectPad(editor.session.pad, scope)
}

function addMod(kind, old = null, target) {
  const s = editor.session,
    v = editor.view
  v.aux = 'Motion'
  v.fold = false
  const mod = s.edit('Add modulation', (p) => {
    const m = patchAddMod(p, kind, old?.name)
    if (old) {
      for (const k of fields[kind]) m[k] = old[k]
      const key = shapes[kind]?.key
      if (key) m[key] = copy(old[key])
    }
    if (kind === 'repeat') {
      const part = target || (!old && s.recentPart)
      if (part && !part.rule) repeat.assign(part, m)
    }
    return m
  })
  if (kind === 'macro') follow({ from: mod.id })
  else open(mod.id)
  return mod
}

function modMenu() {
  const items = modulators.map((kind) => cmd(labels[kind], () => addMod(kind)))
  if (clipboard.motion)
    items.unshift(
      cmd('Paste ' + clipboard.motion.name, () => addMod(clipboard.motion.kind, clipboard.motion))
    )
  return items
}

function assignMacro(anchor, m) {
  const p = editor.session.p
  const slots = p.automation || []
  const options = [cmd('Unassigned', () => apply(0))]
  let selected = 0
  function apply(number) {
    editor.session.edit('Assign host macro', (patch) => publish(patch, m, number))
  }
  for (let i = 1; i <= limits.macroSlots; i++) {
    const owner = slots[i - 1]
    if (owner && owner !== m.id) continue
    if (owner) selected = options.length
    options.push(cmd('Macro ' + i, () => apply(i)))
  }
  openMenu(anchor, 'Host automation', options, selected, (i) => options[i].action())
}

function modActions(m) {
  return [
    cmd('Assignments', () => follow({ from: m.id })),
    ...(m.kind === 'macro' ? [cmd('Host automation…', (anchor) => assignMacro(anchor, m))] : []),
    cmd('Rename', () => rename(m)),
    cmd('Copy ' + m.name, () => {
      clipboard.motion = copy(m)
      say(m.name + ' copied · paste from + Mod')
    }),
    cmd('Duplicate', () => addMod(m.kind, m)),
    ...changeOrder(editor.session.p.mods, m),
    cmd('Remove ' + m.name + ' and routes', () =>
      editor.session.edit('Remove ' + m.name, (p) => remove(p, m))
    )
  ]
}

function frame(m) {
  return editor.view.frames[m.id] || 0
}

export {
  open,
  openPart,
  highlight,
  selectPad,
  setSolo,
  listen,
  tap,
  tapName,
  pin,
  zoomModule,
  addPart,
  partMenu,
  partActions,
  addInsert,
  addFx,
  addSound,
  addSource,
  feed,
  switchType,
  moduleActions,
  selectStroke,
  addMod,
  modMenu,
  modActions,
  rename,
  frame,
  scoped,
  branch
}
