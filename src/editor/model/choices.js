import {
  audioLinks,
  contactLaunch,
  defs,
  effectsFor,
  grainRead,
  labels,
  modEffects,
  modStop,
  variationModes,
  eqBands,
  imprintBands,
  trailBands,
  delayTaps,
  tapKeys
} from '../../knf/patch/catalog.js'
import { chain, insert } from './chain.js'
import { contact } from './contact.js'
import { build } from './create.js'
import { addMod, addSource } from './compose.js'
import { groups } from './groups.js'
import { heldImprint } from './imprint.js'
import { driverId, setDriver, setTap } from './mod_path.js'
import { forStroke } from './selection.js'
import { replace, exchangePlan } from './exchange.js'
import { address, copy, incoming, lookup, partEnabled, read, unique, write } from './patch.js'
import {
  addWire,
  canFeed,
  canFollow,
  inputSettings,
  wireBetween,
  wiresFrom
} from './oscillators.js'
import { validate } from './material.js'
import { addTone, copyInsert, pasteInsert, pasteSource } from './transfer.js'

// keep a latched return in headphones if the candidate feeds it.
// a muted branch farther inside still needs its own pre-level tap.
function destination(s, target) {
  if (!target || (target.kind !== 'lane' && !chain.isInsert(target))) return {}
  const path = chain.path(s.p, target)
  const group = path.find((step) => step.stage.kind === 'groups')?.lane
  const before = path.findLast(
    ({ lane, stage }) =>
      lane !== stage &&
      (lane.id === s.monitor ||
        !s.val(lane, 'on') ||
        !s.val(lane, 'level') ||
        !s.val(stage, 'on') ||
        !s.val(stage, 'mix'))
  )?.lane
  return { group, before }
}

function inputs(s, patch, group) {
  if (!group) return patch.parts
  const routed = patch.parts.filter(
    (b) => b.output === group.id || b.sends?.some((m) => m.to === group.id)
  )
  const active = routed.filter((b) => {
    const scope = s.scope && b.pad + s.scope
    if (!partEnabled(b, patch.local[scope])) return false
    if (b.output === group.id) return true
    return b.sends.some(
      (send) =>
        send.to === group.id && read(patch, send, 'on', scope) && read(patch, send, 'level', scope)
    )
  })
  return active.length ? active : routed
}

// the candidate and the committed edit go through the same patch operation.
// only listening needs a copy. the live session owns undo, ids and local scope.
export function preview(session, owner, apply, { group, before } = {}) {
  const patch = copy(session.p)
  const part = owner && patch.parts.find((b) => b.id === owner.id)
  apply(patch, part)
  const sources = part ? [part] : inputs(session, patch, group)
  const padId = (sources.find((b) => b.pad === session.pad) || sources[0])?.pad ?? session.pad
  const pad = patch.pads.find((d) => d.id === padId)
  const parts = sources.filter((b) => b.pad === padId)
  return { patch: validate(patch), pad, parts, scope: session.scope, monitor: before?.id }
}

function choice(session, owner, name, apply, path) {
  return {
    before: path?.before,
    hear: () => preview(session, owner, apply, path),
    commit() {
      return session.edit(name, (p) => apply(p, owner))
    }
  }
}

// A muted send can still be inspected in Return. Leave a zero base alone
// when a gesture supplies the throw, including one that only fires on B.
export function listenLevel(s, wire) {
  if (!wire) return
  const level = s.val(wire, 'level')
  if (!level && !incoming(s.p, wire.id, 'level').length) return defs.feed.level.initial
  if (!s.val(wire, 'on')) return level
}

// the return is part of the candidate, including its wet path and any
// stroke-specific power. auditioning must not reserve ids in the live patch.
export function sendChoice(s, parts, input, { lane, kind, moving }) {
  const first = parts.find((b) => b.pad === s.pad) || parts[0]
  if (moving && (parts.length !== 1 || !first.sends?.includes(moving)))
    throw Error('Choose a send in this part')
  const existing =
    lane &&
    parts.every((b) => {
      const wire = groups.feed(b, lane, input)
      return moving ? wire === moving : wire
    })
  const current = moving || (parts.length === 1 && lane && groups.feed(first, lane, input))
  const heard = listenLevel(s, current)
  const title = moving
    ? 'Move send'
    : lane
      ? 'Send to ' + lane.name
      : 'Add ' + labels[kind] + ' send'

  function apply(p) {
    const target = lane
      ? lookup(p, lane.id)
      : groups.addReturn(p, labels[kind] + ' return', [], kind)
    if (moving) {
      const b = p.parts.find((b) => b.id === first.id)
      const send = b.sends.find((m) => m.id === moving.id)
      return groups.move(p, b, send, target, input)
    }

    let selected
    for (const part of parts) {
      const b = p.parts.find((b) => b.id === part.id)
      const wire =
        groups.feed(b, target, input) || s.localize(groups.send(p, b, target, input), b.pad, p)
      if (part === first) selected = wire
    }
    return selected
  }

  return {
    current: !!existing,
    listenLevel: heard,
    hear(isolate) {
      let send
      const result = preview(s, first, (p) => {
        send = apply(p)
        if (isolate && heard != null) {
          const scope = s.scopeFor(current)
          write(p, send, 'on', 1, scope)
          write(p, send, 'level', heard, scope)
        }
      })
      if (isolate) result.monitor = send.to
      return result
    },
    commit: () => (existing ? groups.feed(first, lane, input) : s.edit(title, apply))
  }
}

export function modulationChoice(s, kind, to, key, amount) {
  return choice(
    s,
    s.owners.get(to),
    'Connect ' + labels[kind],
    (p, part) => {
      const source = s.newMovement(kind, part, p)
      if (kind === 'variation' && !s.kit) {
        source.order = Object.keys(variationModes).indexOf('held')
        source.slots = 4
      }
      return s.newConnection(source, to, key, p, amount)
    },
    destination(s, s.byId.get(to))
  )
}

// Replacing an existing curve leaves its clock, duration and routes alone.
// A new one takes its timing from the cut and can be wired in the same edit.
export function contourChoice(s, curve, { m, key } = {}, amount, signed = false) {
  const replacing = m && !key
  return choice(
    s,
    s.owners.get(m?.id),
    replacing ? 'Replace curve' : key ? 'Connect ' + curve.name : 'Add Contour',
    (p) => {
      if (replacing) {
        const target = lookup(p, m.id)
        target.line = copy(curve.line)
        return target
      }
      const { name, ...settings } = curve
      const mod = addMod(p, 'contour', name, copy(settings))
      if (key) {
        const link = s.newConnection(mod, m.id, key, p, amount)
        if (signed) link.scale = 1
      }
      return mod
    },
    destination(s, m)
  )
}

function addingSource(s, part, target, title, make) {
  return choice(s, part, title, (p, owner) => {
    const receiver = target && owner.sources.find((m) => m.id === target.id)
    if (target && !receiver) throw Error('Choose an oscillator in the same part')
    const { node, sources } = make(p, owner, receiver)
    for (const source of sources) s.localize(source, owner.pad, p)
    return node
  })
}

export function sourceChoice(s, part, kind, target = null, mode = 0) {
  if (target) return extensionChoice(s, part, target, kind, true, mode)
  return addingSource(s, part, null, 'Add ' + labels[kind], (p, owner) => {
    const node = addSource(p, owner, kind)
    return { node, sources: [node] }
  })
}

// adding an input starts it silent at the mixer. adding a receiver leaves
// the existing oscillator's direct level alone. moving an end keeps its controls.
export function extensionChoice(s, part, pivot, kind, input, mode, selected) {
  const settings = inputSettings(kind, mode)
  return addingSource(s, part, pivot, 'Add ' + labels[kind], (p, owner, fixed) => {
    const receiver = audioLinks[mode].id === 'sync' ? { ratio: 1.5 } : {}
    const node = addSource(p, owner, kind, input ? { ...settings.source, level: 0 } : receiver)
    const [from, to] = input ? [node, fixed] : [fixed, node]
    if (selected) {
      const wire = owner.wires.find((w) => w.id === selected.id)
      setDriver(wire, from.id)
      wire.to = to.id
    } else addWire(p, owner, from, to, settings.wire)
    return { node, sources: [node] }
  })
}

export function companionChoice(s, part, parent, mode) {
  const twin = mode === 'twin'
  const title = twin ? 'Add detuned voice' : 'Add sub oscillator'
  return addingSource(s, part, parent, title, (p, owner, reference) => {
    const name = unique(owner.sources, twin ? 'Twin' : 'Sub')
    const node =
      mode === 'sine'
        ? addSource(p, owner, 'osc', { shape: 0 })
        : addTone(p, owner, reference, s.scopeFor(reference) ? s.scope : 'both')
    Object.assign(node, { name, follows: reference.id, width: 0, level: 40 })
    if (twin) node.offsetHz = 0.8
    else node.pitch = -12
    return { node, sources: [node] }
  })
}

export function modTapChoice(s, plug, tap) {
  const part = s.owners.get(plug.id)
  const source = part?.sources.find((m) => m.id === driverId(plug))
  if (!source || s.byId.get(plug.id) !== plug) throw Error('Choose an input in this part')
  modStop(source, tap)
  return choice(
    s,
    part,
    'Change modulation tap',
    (p) => {
      const target = lookup(p, plug.id)
      setTap(target, tap)
      return target
    },
    destination(s, plug)
  )
}

// a filter reads a source before its level. one source can colour several
// filters and still supply a pitch reference or another oscillator's input.
export function filterInputChoice(s, filter, source) {
  const part = s.owners.get(filter.id)
  if (chain.modSource(part, filter)) throw Error('Filter FM needs the main signal path')
  const make = source === 'new'
  if (!part || !Object.hasOwn(filter, 'fm') || (source && !make && !part.sources.includes(source)))
    throw Error('Choose a source and filter in the same part')
  const name = source ? 'Connect filter FM' : 'Disconnect filter FM'
  return choice(
    s,
    part,
    name,
    (p, owner) => {
      const fx = lookup(p, filter.id)
      if (!source) {
        setDriver(fx)
        return fx
      }
      const node = make
        ? addSource(p, owner, 'osc', {
            name: unique(owner.sources, 'Sine'),
            shape: 0,
            ratio: 2,
            width: 0,
            level: 0
          })
        : lookup(p, source.id)
      const scope = s.scopeFor(filter)
      if (!fx.driver && !read(p, fx, 'fm', scope) && !s.targets.has(fx.id + '.fm'))
        write(p, fx, 'fm', 12, scope)
      setDriver(fx, node.id)
      return node
    },
    destination(s, filter)
  )
}

// the link belongs to both strokes. only the edited stroke has to switch
// readers. a new contact supplies timing without adding its own sound.
export function contactInputChoice(s, take, source) {
  const part = s.owners.get(take.id)
  const make = source === 'new'
  if (
    !part ||
    !contact.receivers(part).includes(take) ||
    (source && !make && !contact.senders(part).includes(source))
  )
    throw Error('Choose a Contact and Sample in the same part')
  const name = source ? 'Connect Contact' : 'Disconnect Contact'
  return choice(s, part, name, (p, owner) => {
    const reader = owner.sources.find((m) => m.id === take.id)
    if (!source) {
      delete reader.triggerFrom
      return reader
    }
    const input = make
      ? addSource(p, owner, 'contact', { level: 0 })
      : owner.sources.find((m) => m.id === source.id)
    reader.triggerFrom = input.id
    const scope = s.scopeFor(take)
    if (read(p, reader, 'clock', scope) !== grainRead) write(p, reader, 'clock', grainRead, scope)
    if (read(p, reader, 'gate', scope) !== contactLaunch)
      write(p, reader, 'gate', contactLaunch, scope)
    return input
  })
}

export function tuningChoice(s, source, reference) {
  const part = s.owners.get(source.id)
  if (reference && (!part.sources.includes(reference) || !canFollow(part, source, reference)))
    throw Error('Choose an independent pitch in this part')

  return choice(s, part, 'Tune ' + source.name, (p, owner) => {
    const node = owner.sources.find((m) => m.id === source.id)
    if (reference) node.follows = reference.id
    else delete node.follows
  })
}

export function pasteSourceChoice(s, part, bundle, target, mode) {
  const name = bundle.sources[bundle.root].name
  return addingSource(s, part, target, 'Paste ' + name, (p, owner, receiver) =>
    pasteSource(p, bundle, owner, receiver, mode)
  )
}

// wiring belongs to the part. each stroke may play the same connection
// differently, so an existing wire needs only a parameter change.
export function feedChoice(s, source, target, mode, selected) {
  const part = s.owners.get(source.id)
  if (
    !part?.sources.includes(source) ||
    (target && (!part.sources.includes(target) || !canFeed(part, source, target)))
  )
    throw Error('Choose an independent oscillator in this part')
  if (mode != null && !audioLinks[mode]) throw Error('Choose an input type')

  const outputs = wiresFrom(part, source)
  const existing = target && wireBetween(part, source, target)
  const free = target ? outputs.find((w) => !w.to) : outputs.length === 1 && outputs[0]
  const wire = selected || existing || free
  if ((wire && !part.wires?.includes(wire)) || (!target && !wire))
    throw Error('Choose a connection')
  if (existing && existing !== wire) throw Error('Already connected')

  const to = target?.id || ''
  const scope = s.scopeFor(source)
  const action = target ? 'Connect oscillator' : 'Disconnect oscillator'
  const result = choice(s, part, action, (p, owner) => {
    if (!wire) {
      const from = owner.sources.find((m) => m.id === source.id)
      const receiver = owner.sources.find((m) => m.id === to)
      const options = inputSettings(source.kind, mode ?? 0).wire
      return s.localize(addWire(p, owner, from, receiver, options), owner.pad, p)
    }
    const current = owner.wires.find((w) => w.id === wire.id)
    setDriver(current, source.id)
    current.to = to
    if (mode != null && read(p, current, 'link', scope) !== mode)
      write(p, current, 'link', mode, scope)
    return current
  })
  if (wire?.from === source.id && wire.to === to) {
    result.commit = () => {
      if (mode != null) s.update(wire, 'link', mode)
      return wire
    }
  }
  return result
}

function insertTarget(p, owner, source) {
  if (source && !owner?.sources?.includes(source)) throw Error('Choose a source in this part')
  const target = source || owner
  if (!target) return
  const node = lookup(p, target.id)
  if (!node) throw Error('Choose an insert path')
  return node
}

function processorChoice(
  s,
  target,
  action,
  { index, band, parallel, division, source, pin },
  make
) {
  const owner = s.owners.get(target?.id)
  const apply = (p) => {
    if (source && (parallel || band)) throw Error('Keep the modulation path in series')
    let at = insertTarget(p, target, source)
    if (at?.kind === 'parallel') {
      const lane = s.localize(chain.branch(p, at), owner?.pad, p)
      return make(p, lane, index)
    }
    if (owner?.sources.includes(target)) {
      const b = lookup(p, owner.id)
      at = band ? groups.addBand(p, b, at) : groups.addSources(p, b, [at])
    }
    if (parallel) {
      // bypass the whole split on the other stroke, even if one return is later muted.
      const split = insert(p, at, 'parallel', { type: division?.type ?? 0 }, index)
      s.localize(split, owner?.pad, p)
      return make(p, split.lanes[(division?.input ?? 2) - 1])
    }
    // appending in a pinned receiver extends just its tap. inserting
    // earlier leaves all receivers attached to the same stages.
    const extend = pin && index == null
    const gap = extend ? modStop(source, pin.modTap) : index
    const node = s.localize(make(p, at, gap), owner?.pad, p)
    if (extend) setTap(lookup(p, pin.id), node.id)
    return node
  }
  return choice(s, owner, action, apply, destination(s, target))
}

// A starting sound is an ordinary copied chain. It uses the same slot
// budget, audition and editing path as one borrowed from another patch.
function shimmer() {
  const p = build('Shimmer')
  const room = insert(p, null, 'room', {
    name: p.name,
    time: 18,
    size: 84,
    bloom: 83,
    decay: 5800,
    damp: 58,
    motion: 26,
    cut: 190,
    width: 100,
    mix: 32
  })
  insert(p, room, 'transpose', { tune: 12, time: 72, blur: 9, mix: 64 })
  return copyInsert(p, room)
}

function flange() {
  const p = build('Flange')
  const pair = insert(p, null, 'parallel', { name: p.name, mix: 82 })
  const [reference, sweep] = pair.lanes
  reference.name = 'Head 1'
  sweep.name = 'Head 2'
  sweep.invert = 1
  const voice = { type: 0, rate: 0.16, spread: 0, cut: 20, mix: 100 }
  // The moving head passes the fixed one twice each turn.
  insert(p, reference, 'chorus', { ...voice, name: 'Fixed', time: 2.5, depth: 0 })
  insert(p, sweep, 'chorus', { ...voice, name: 'Sweep', time: 0.5, depth: 2 })
  return copyInsert(p, pair)
}

export function imprintChoice(s, source, target) {
  const settings = heldImprint(source)
  return choice(
    s,
    null,
    target ? 'Replace tone' : 'Add Imprint',
    (p) =>
      target ? Object.assign(lookup(p, target.id), settings) : insert(p, null, 'imprint', settings),
    destination(s, target)
  )
}

export function copyImprint(source) {
  const p = build('Imprint')
  return copyInsert(p, insert(p, null, 'imprint', heldImprint(source)))
}

// Borrow the drawing from a copied effect. The receiving instrument owns
// the clock, signal path and every assignment to the points in the drawing.
export function listenSetting(s, target, key, value) {
  const scope = s.scopeFor(target)
  return preview(
    s,
    s.owners.get(target.id),
    (p) => write(p, lookup(p, target.id), key, value, scope),
    destination(s, target)
  )
}

// hear one component at a known level, including inactive sections of a sound.
// disable only the assignments that would move the isolated controls.
export function listenAlone(s, target, values) {
  const owner = s.owners.get(target.id)
  const trial = preview(
    s,
    owner,
    (p) => {
      const m = lookup(p, target.id)
      const set = (node, key, value) => {
        node[key] = value
        for (const fields of Object.values(p.local)) delete fields[address(node, key)]
      }
      set(m, 'on', 1)
      for (const [key, value] of Object.entries(values)) set(m, key, value)
      for (const link of incoming(p, m.id)) if (Object.hasOwn(values, link.key)) set(link, 'on', 0)
    },
    destination(s, target)
  )
  trial.monitor = target.id
  return trial
}

const drawings = {
  echo: { name: 'taps', keys: tapKeys },
  trails: { name: 'steps', keys: trailBands.map((b) => b.key) },
  eq: { name: 'curve', keys: eqBands.flatMap((b) => [b.shape, b.freq, b.gain, b.width]) },
  imprint: { name: 'tone', keys: imprintBands.map((b) => b.key) }
}

export function drawingChoice(s, target, name, values) {
  const scope = s.scopeFor(target)
  const owner = s.owners.get(target.id)
  const changes = Object.entries(values).filter(([k, value]) => s.val(target, k) !== value)
  const apply = (p) => {
    const m = lookup(p, target.id)
    for (const [k, value] of changes) write(p, m, k, value, scope)
    return m
  }
  const key =
    target.kind === 'echo' ? delayTaps.find((t) => values[t.level])?.level : changes[0]?.[0]
  return {
    name,
    key,
    current: !changes.length,
    choice: choice(s, owner, name, apply, destination(s, target))
  }
}

export function drawingChoices(s, target, bundle) {
  const shape = drawings[target.kind]
  if (!shape || bundle?.processor?.kind !== target.kind) return []
  const sources = bundle.strokeNames
    ? ['A', 'B'].map((stroke) => forStroke(bundle, stroke).processor)
    : [bundle.processor]
  const split = sources.length > 1 && shape.keys.some((k) => sources[0][k] !== sources[1][k])
  const items = []
  for (const [i, source] of sources.entries()) {
    if (i && !split) break
    if (source.kind === 'imprint' && source.motion === 100) continue
    const name = 'Paste ' + shape.name + (split ? ' · ' + bundle.strokeNames[i] : '')
    const values = Object.fromEntries(shape.keys.map((k) => [k, source[k]]))
    if (source.kind === 'imprint') values.motion = 0
    const item = drawingChoice(s, target, name, values)
    if (!item.current) items.push(item)
  }
  return items
}

export function insertOptions(part, slots, source) {
  if (slots <= 0) return []
  if (source) return [...modEffects]
  const options = [...effectsFor(part)]
  if (!part) {
    for (const [after, sound] of [
      ['room', shimmer()],
      ['chorus', flange()]
    ]) {
      if (chain.accepts(part, slots, chain.requirements(sound.processor)))
        options.splice(options.indexOf(after) + 1, 0, sound)
    }
  }
  return options
}

export function insertChoice(s, target, option, place = {}) {
  if (option.processor) return pasteChoice(s, target, option, place, 'Add')
  const settings = option === 'parallel' && place.division ? { type: place.division.type } : {}
  return processorChoice(s, target, 'Add ' + labels[option], place, (p, at, index) =>
    insert(p, at, option, settings, index)
  )
}

export function pasteChoice(s, target, bundle, place = {}, action = 'Paste') {
  return processorChoice(s, target, action + ' ' + bundle.processor.name, place, (p, at, index) =>
    pasteInsert(p, bundle, at, index)
  )
}

export function moveChoice(s, node, path) {
  const owner = s.owners.get(path.owner?.id)
  const apply = (p) => {
    const target = insertTarget(p, path.owner, path.source)
    const to = path.source ? target : target?.fx || p.bus
    return chain.move(p, lookup(p, node.id), to, path.index, s.local)
  }
  return choice(s, owner, 'Move ' + node.name, apply, destination(s, path.owner))
}

export function exchangeChoice(s, m, kind) {
  const path = destination(s, m)
  const owner = s.owners.get(m.id)
  return {
    ...exchangePlan(s.p, owner, m, kind),
    before: path.before,
    hear() {
      const trial = preview(s, owner, (p) => replace(p, lookup(p, m.id), kind), path)
      // retain a solo or tap on this path. a monitor elsewhere could
      // otherwise mask the exchange, especially in a kit.
      const contains = (id) => id && (id === owner?.id || id === owner?.pad)
      if (!owner || contains(s.solo)) trial.solo = s.solo
      if (s.monitor === m.id || (!path.before && contains(s.monitor))) trial.monitor = s.monitor
      return trial
    },
    commit: () => s.swapModule(m, kind)
  }
}
