import { matchLevel } from './level_match.js'
import { hitAction } from '../modules/hit_input.js'
import { dustAction } from '../modules/dust_taps.js'
import { portName } from './ports.js'
import { bandName, separated } from '../model/outlets.js'
import {
  modulators,
  synths,
  menuTaps,
  labels,
  isOscillator,
  canDrive,
  shapes,
  limits
} from '../../knf/patch/catalog.js'
import { cmd } from '../fabric/elements.js'
import { openMenu, openCommands } from '../fabric/menu.js'
import { branch as patchBranch } from '../model/branch.js'
import { remove, publish } from '../model/compose.js'
import { companions } from '../modules/tuning.js'
import { wirePicker } from './wire_picker.js'
import { available, hasEarly } from '../model/assignment.js'
import { copyMovement, pasteMovement, separate } from '../model/movements.js'
import { hostPath } from '../model/automation.js'
import { copy, modules, partEnabled } from '../model/patch.js'
import { forStroke } from '../model/selection.js'
import { copyParts, localParts } from '../model/transfer.js'
import { browse, drawingCommand } from '../library/browser.js'
import { scoped, changeOrder, rename } from './commands.js'
import { chain } from '../model/chain.js'
import { sendAction } from './sends.js'
import { outputAction, sourceOutputs, bandOutputs } from './groups.js'
import { copyModule } from './module_items.js'
import { insertActions } from './insert_actions.js'
import { modTargets, targetName } from './driver.js'
import { addPart } from './build.js'
import { keepWave } from './cycle_picker.js'
import { fromCut, fromResonator, fromTable, useIn } from './capture.js'
import { get, part, editor, strokeLabel, clipboard, offerBand } from './context.js'
import { setSolo, soloAction, listen, tapName } from './listening.js'
import { say } from './messages.js'
import { atStrike } from '../model/pattern_lane.js'
import { repeat } from '../model/repeat.js'
import {
  editInput,
  editRepeat,
  openDrawing,
  follow,
  open,
  openField,
  pin,
  setDock,
  traceListener
} from './navigation.js'

function partMenu() {
  const list = synths.map((kind) => cmd(labels[kind], () => addPart(kind)))
  list.push(cmd('Borrow parts…', () => browse('parts')))
  const s = editor.session
  const bundle = clipboard.part
  if (!bundle) return scoped(list)

  const label = 'Paste ' + bundle.parts[0].name
  if (!bundle.strokeNames || (s.kit && !s.local)) {
    list.unshift(cmd(label, () => addPart(null, bundle)))
    return scoped(list)
  }

  const target = s.local ? ' → ' + strokeLabel(s) : ''
  const choices = bundle.strokeNames.map((name, i) => {
    const scope = i ? 'B' : 'A'
    const off = partEnabled(bundle.parts[0], bundle.strokes[scope]) ? '' : ' (off)'
    return cmd(label + ' · ' + name + off + target, () => addPart(null, forStroke(bundle, scope)))
  })
  return [...choices, ...scoped(list)]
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

export function listenerActions(b) {
  const p = editor.session.p
  const listeners = modules(p).filter((m) => m.listen === b.id)
  const items = listeners.map((m) => {
    const name = listeners.length === 1 ? 'Edit ' + m.name : m.name
    const path =
      m.kind === 'follower'
        ? 'Motion'
        : chain
            .path(p, m)
            .map(({ lane }) => lane.name)
            .join(' › ')
    return { ...cmd(name, () => traceListener(b, m)), hint: path || 'Shared' }
  })

  const actions = []
  if (items.length === 1) actions.push(items[0])
  if (items.length > 1)
    actions.push(cmd('Listeners…', (anchor) => openCommands(anchor, b.name, items)))
  actions.push(cmd('Add Follower', () => addMod('follower', b)))
  return actions
}

function partActions(b) {
  return [
    soloAction(b),
    cmd('Voice stack…', () => openField(b.amp.id, 'stackDetune', false)),
    outputAction([b]),
    sendAction([b]),
    ...listenerActions(b),
    cmd('Rename', () => rename(b)),
    cmd(b.rule ? 'Edit ' + get(b.rule).name : 'Repeat ' + b.name, () =>
      b.rule ? open(b.rule) : addMod('repeat', b)
    ),
    copyAction(b),
    cmd('Duplicate · independent', () => addPart(null, localParts(editor.session.p, [b]))),
    cmd('Duplicate · share modulation', () =>
      addPart(null, localParts(editor.session.p, [b]), true)
    ),
    ...(!editor.session.kit ? changeOrder(editor.session.p.parts, b) : []),
    ...(editor.session.group.length > 1 ? [cmd('Remove part', () => removePart(b))] : [])
  ]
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
        patchBranch.separate(p, b, m, phases)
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
  const taps = menuTaps[m.kind]?.filter((tap) => tap !== 'early' || hasEarly(s, m))
  const listenTo = (band) => {
    const hearing = s.monitor === m.id && s.band === band
    const name = taps ? band || 'output' : tapName(m, band)
    const label = hearing ? 'Stop listening' : 'Listen · ' + name
    return cmd(label, () => listen(m.id, band))
  }
  const match = matchLevel(m)
  const list = [
    ...(taps ?? []).map(listenTo),
    listenTo(''),
    ...(match ? [match] : []),
    ...(offerBand(m) ? [listenTo('rest'), listenTo('band')] : []),
    { ...keep, separate: !!taps },
    cmd('Rename', () => rename(m))
  ]
  if (m.kind === 'amp') list.push(outputAction([b]), sendAction([b]), ...listenerActions(b))
  const replace = useIn(m)
  if (replace) list.push(replace)
  if (shapes[m.kind]?.key === 'asset') list.push(fromCut(m))
  const drawing = shapes[m.kind]?.editor
  if (drawing && m.id !== editor.view.drawingId) list.push(cmd(drawing, () => openDrawing(m)))
  const borrow = drawingCommand(m)
  if (borrow) list.push(borrow)
  if (isOscillator(m)) list.push(keepWave(m))
  if (m.kind === 'table') list.push(fromTable(m))
  if (m.kind === 'body') list.push(...fromResonator(m))
  if (m.kind === 'take') list.push(hitAction(m))
  if (m.kind === 'dust') list.push(dustAction(m))
  if (synths.includes(m.kind)) {
    const dest = sourceOutputs(m, b)
    list.push(
      cmd((separated(m) ? portName(m) : 'Output') + ' · ' + dest.output, (anchor) =>
        openCommands(anchor, 'Route ' + m.name, dest.options)
      ),
      sendAction([b], { from: m.id }),
      copyModule(m, b)
    )
    if (bandName(m)) {
      const band = bandOutputs(m, b)
      list.push(
        cmd(band.title + ' → ' + band.output, (anchor) =>
          openCommands(anchor, portName(m, true), band.options)
        )
      )
    }
    const options = patchBranch.available(s.p, b, m)
    if (options.split) list.push(cmd('Split highs into a new source', () => branch(m, true)))
    if (options.move) {
      const caution = options.nonlinear.length ? ' · separate ' + options.nonlinear.join(', ') : ''
      const name = options.linked
        ? 'Move ' + m.name + ' and linked sources to a part'
        : 'Give ' + m.name + ' its own part'
      list.push(cmd(name + caution, () => branch(m, false)))
    }
    if (isOscillator(m)) {
      if (ms.length < limits.chain) list.push(...companions(m))
      list.push(cmd('Add input…', (anchor) => wirePicker(anchor, m, true)))
    }
    if (canDrive(m)) list.push(cmd('Add target…', (anchor) => wirePicker(anchor, m, false)))
    const targets = modTargets(m)
    if (targets.length === 1) {
      const [to] = targets
      list.push(cmd('Edit ' + targetName(to), () => editInput(to.id)))
    } else if (targets.length) {
      list.push(
        cmd('Edit modulation…', (anchor) =>
          openCommands(
            anchor,
            m.name,
            targets.map((to) => cmd(targetName(to), () => editInput(to.id)))
          )
        )
      )
    } else if (m.modFx?.length) {
      list.push(cmd('Mod FX · No target', () => open(m.modFx[0].id)))
    }
    list.push(...changeOrder(ms, m))
  }
  if (chain.isInsert(m) || m.kind === 'amp') {
    const routes = insertActions(m)
    if (routes.length) routes[0].separate = true
    list.push(...routes)
  }
  if (b) list.push({ ...copyAction(b, 'Copy ' + b.name + ' part'), separate: true })
  if (m.kind !== 'amp' && (!ms?.includes(m) || ms.length > 1))
    list.push(cmd('Remove ' + m.name, () => s.edit('Remove ' + m.name, (p) => remove(p, m))))
  return list
}

function newMovement(name, create) {
  const mod = editor.session.edit(name, create)
  if (mod.kind === 'macro') follow({ from: mod.id })
  else open(mod.id)
  return mod
}

function addMod(kind, target) {
  return newMovement('Add ' + labels[kind], () => editor.session.newMovement(kind, target))
}

function modMenu() {
  const items = modulators.map((kind) => cmd(labels[kind], () => addMod(kind)))
  const data = clipboard.motion
  if (data) {
    const name = 'Paste ' + data.source.name
    items.unshift(cmd(name, () => newMovement(name, (p) => pasteMovement(p, data).source)))
  }
  return items
}

function hostAction(m, key) {
  const s = editor.session
  const path = hostPath(m, key)
  if (!path || s.byId.get(m.id) !== m || s.scopeFor(m) || !available(s, m, key)) return

  const lanes = s.p.automation || []
  const current = lanes.indexOf(path) + 1
  const label = m.kind === 'macro' ? 'Macro ' : 'Slot '

  function choose(anchor) {
    const slots = [0]
    for (let i = 1; i <= limits.macroSlots; i++) {
      if (!lanes[i - 1] || i === current) slots.push(i)
    }
    if (slots.length === 1) return say('All host slots are in use')
    const items = slots.map((n) => ({ name: n ? label + n : 'Unassigned' }))
    openMenu(anchor, 'Host automation', items, slots.indexOf(current), (i) => {
      const slot = slots[i]
      if (slot === current) return
      const name = slot ? 'Assign ' + label + slot : 'Unassign ' + label + current
      s.edit(name, (p) => publish(p, m, slot, key))
    })
  }

  return { name: 'Host automation…', hint: current ? label + current : '', slot: current, action: choose }
}

export function repeatChoices(rules, pick, current) {
  return rules.map((rule) => {
    const parts = repeat.parts(editor.session.p, rule)
    const hint = parts.length === 1 ? parts[0].name : parts.length + ' parts'
    return { ...cmd(rule.name, () => pick(rule)), hint, current: current && rule === current }
  })
}

function movementActions(m) {
  const actions = [cmd('Assignments', () => follow({ from: m.id }))]
  if (!atStrike(m)) return actions

  actions.push(
    cmd('Edit in Pattern', () => {
      editor.view.lockMod = m.id
      setDock('Pattern')
    })
  )

  const { p } = editor.session
  const rules = p.mods.filter(
    (rule) => rule.kind === 'repeat' && repeat.holdTargets(p, rule).some((t) => t.source === m)
  )
  if (rules.length === 1) {
    actions.push({ ...cmd('Edit in Repeat', () => editRepeat(rules[0], m)), hint: rules[0].name })
  } else if (rules.length > 1) {
    actions.push(
      cmd('Edit in Repeat…', (anchor) => {
        const items = repeatChoices(rules, (rule) => editRepeat(rule, m))
        openCommands(anchor, m.name, items)
      })
    )
  }
  return actions
}

export function motionClipboard(m) {
  const items = [
    cmd('Copy ' + m.name, () => {
      clipboard.motion = copyMovement(editor.session.p, m.id)
      say('Copied ' + m.name)
    })
  ]
  const curve = clipboard.motion?.source
  const replace = m.kind === 'contour' && useIn(m)
  if (replace) items.push(replace)
  if (m.kind === 'contour' && curve?.kind === 'contour')
    items.push(
      cmd('Paste curve · ' + curve.name, () =>
        editor.session.reshape(m, (line) => Object.assign(line, copy(curve.line)))
      )
    )
  return items
}

function modActions(m) {
  const host = m.kind === 'macro' && hostAction(m, 'value')
  return [
    ...movementActions(m),
    ...(host ? [host] : []),
    cmd('Rename', () => rename(m)),
    ...motionClipboard(m),
    cmd('Duplicate', () => newMovement('Duplicate ' + m.name, (p) => separate(p, m))),
    ...changeOrder(editor.session.p.mods, m),
    cmd('Remove ' + m.name + ' and routes', () =>
      editor.session.edit('Remove ' + m.name, (p) => remove(p, m))
    )
  ]
}

export {
  partMenu,
  partActions,
  moduleActions,
  addMod,
  modMenu,
  modActions,
  hostAction,
  movementActions,
  branch
}
