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
import { cmd } from '../fabric/elements.js'
import { openMenu } from '../fabric/menu.js'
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
import { copyParts } from '../model/transfer.js'
import { borrow } from './borrow.js'
import { get, part, editor, clipboard } from './context.js'
import { setSolo, soloAction, listen, tapName } from './listening.js'
import { say, ask } from './messages.js'
import { openBank, follow, open, pin } from './navigation.js'

function addPart(kind, bundle = null, share = false) {
  const s = editor.session
  const b = bundle
    ? s.pasteParts(bundle, share)
    : s.edit('Add part', (p) => s.localize(patchAddPart(p, kind, '', s.pad), s.pad))
  open(b.sources[0].id)
}

function partMenu() {
  const list = synths.map((kind) => cmd(labels[kind], () => addPart(kind)))
  const bundle = clipboard.part
  if (bundle) list.unshift(cmd('Paste ' + bundle.parts[0].name, () => addPart(null, bundle)))
  list.push(cmd('Borrow parts…', () => borrow(false, (data) => addPart(null, data))))
  return scoped(list)
}

function strokeLabel(s, scope) {
  if (scope === 'both') return 'both strokes'
  return scope === 'A' ? s.padData.main : s.padData.alt
}

function scoped(items, local = true) {
  const { session: s } = editor
  if (!s.local) return items
  const suffix = ' · ' + strokeLabel(s, local ? s.scope : 'both')
  return items.map((item) => ({ ...item, name: item.name + suffix }))
}

function copyAction(b, name = 'Copy part') {
  const s = editor.session
  const scope = s.scopeFor(b) ? s.scope : 'both'
  const suffix = s.kit ? ' · ' + strokeLabel(s, scope) : ''
  return cmd(name + suffix, () => {
    clipboard.part = copyParts(s.p, [b], scope)
    say(b.name + ' copied · paste it from + Part')
  })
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
    soloAction(b),
    cmd('Rename', () => rename(b)),
    cmd(b.rule ? 'Edit ' + get(b.rule).name : 'Repeat ' + b.name, () =>
      b.rule ? open(b.rule) : addMod('repeat', null, b)
    ),
    copyAction(b),
    cmd('Duplicate · independent', () => addPart(null, copyParts(editor.session.p, [b]))),
    cmd('Duplicate · share modulation', () =>
      addPart(null, copyParts(editor.session.p, [b]), true)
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
  const pinned = editor.view.kept.includes(m.id)
  const keep = cmd(pinned ? 'Unpin from Desk' : 'Pin on Desk', () => pin(m.id))
  if (m.kind === 'main') return [keep]
  const hearing = s.monitor === m.id && !s.band
  const list = [
    cmd(hearing ? 'Stop listening' : 'Listen · ' + tapName(m), () => listen(m.id)),
    keep,
    cmd('Rename', () => rename(m))
  ]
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
  if (b) list.push(copyAction(b, 'Copy ' + b.name + ' part'))
  if (!['echo', 'amp'].includes(m.kind) && (!ms?.includes(m) || ms.length > 1))
    list.push(cmd('Remove ' + m.name, () => s.edit('Remove ' + m.name, (p) => remove(p, m))))
  return list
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

export {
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
  addMod,
  modMenu,
  modActions,
  rename,
  scoped,
  branch
}
