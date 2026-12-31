import {
  audioLinks,
  hitLaunch,
  hitClocks,
  isImpactSource,
  impactSources,
  limits,
  defs,
  feedbackPaths,
  grainRead,
  labels,
  modStop,
  variationModes,
  stepCells,
  eqBands,
  imprintBands,
  trailBands,
  delayTaps,
  echoLimit,
  tapKeys
} from '../../knf/patch/catalog.js'
import { chain, insert } from './chain.js'
import { build } from './create.js'
import { addEffect, addWetReturn, effectName } from './effect_recipes.js'
import { addMod, addSource, multiplyVia } from './compose.js'
import { groups } from './groups.js'
import { heldImprint, heldTone } from './imprint.js'
import { driverId, filterInputs, setDriver, setTap } from './mod_path.js'
import { upstream } from './movements.js'
import { forStroke } from './selection.js'
import { replace, exchangePlan } from './exchange.js'
import {
  address,
  copy,
  incoming,
  lookup,
  partEnabled,
  paths,
  read,
  unique,
  write
} from './patch.js'
import {
  acceptsDriver,
  addWire,
  canFeed,
  companionTone,
  connected,
  freeOutput,
  hitSource,
  matchesOutlet,
  canFollow,
  inputSettings,
  wireBetween,
  wiresFrom
} from './oscillators.js'
import { media, validate } from './material.js'
import { variationRows } from './variation.js'
import { addTone, copyInsert, pasteSource } from './transfer.js'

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
  const item = apply(patch, part)
  const sources = part ? [part] : inputs(session, patch, group)
  const padId = (sources.find((b) => b.pad === session.pad) || sources[0])?.pad ?? session.pad
  const pad = patch.pads.find((d) => d.id === padId)
  const parts = sources.filter((b) => b.pad === padId)
  const monitor = before?.tap ? before.tap(patch) : before?.id
  const candidate = { patch: validate(patch), pad, parts, scope: session.scope, monitor }
  // A single press should reach the last tap, even on a two-second delay.
  if (item?.kind === 'echo') candidate.listenMs = echoLimit + 350
  return candidate
}

export function previewAt(s, target, apply) {
  return preview(s, s.owners.get(target.id), apply, destination(s, target))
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
export function sendChoice(s, parts, input, { lane, effect, moving }) {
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
      : 'Add ' + effectName(effect) + ' send'

  function apply(p) {
    const target = lane ? lookup(p, lane.id) : addWetReturn(p, effect)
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

// Reuse a dormant response, including its curve, depth and stroke settings.
// An active connection is the unchanged reference in the picker.
export function connectionChoice(s, from, to, key) {
  const existing = s.connection(from, to, key)
  const current = !!existing && !!s.val(existing, 'on')
  function apply(p) {
    if (!existing) return s.newConnection(from, to, key, p)
    if (!current) write(p, lookup(p, existing.id), 'on', 1, s.scopeFor(existing))
  }
  return {
    current,
    hear: () => previewAt(s, s.byId.get(to), apply),
    commit: () => s.connect(from, to, key)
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

// A candidate changes what drives the listener, leaving the whole mix audible.
export function inputChoice(s, listener, id) {
  const { group } = destination(s, listener)
  return choice(
    s,
    s.owners.get(listener.id),
    'Change input',
    (p) => {
      const node = lookup(p, listener.id)
      if (id == null) delete node.listen
      else node.listen = id
      return node
    },
    { group }
  )
}

export function scalingChoice(s, link, id, multiply = false) {
  return choice(
    s,
    s.owners.get(link.to),
    'Scale modulation',
    (p) => {
      const route = lookup(p, link.id)
      if (multiply) return multiplyVia(p, route, id)
      route.via = id
      return route
    },
    destination(s, s.byId.get(link.to))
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

export function sourceChoice(s, part, kind, { target, mode = 0, depth } = {}) {
  if (target) return extensionChoice(s, part, target, kind, { input: true, mode, depth })
  return addingSource(s, part, null, 'Add ' + labels[kind], (p, owner) => {
    const node = addSource(p, owner, kind)
    return { node, sources: [node] }
  })
}

// adding an input starts it silent at the mixer. adding a receiver leaves
// the existing oscillator's direct level alone. moving an end keeps its controls.
export function extensionChoice(s, part, pivot, kind, { input, mode, move, depth }) {
  const settings = inputSettings(kind, mode, { input, depth })
  return addingSource(s, part, pivot, 'Add ' + labels[kind], (p, owner, fixed) => {
    const start = input ? { ...settings.source, level: 0 } : { ...settings.target }
    if (start.name) start.name = unique(owner.sources, start.name)
    const node = addSource(p, owner, kind, start)
    const [from, to] = input ? [node, fixed] : [fixed, node]
    if (move) {
      const wire = owner.wires.find((w) => w.id === move.id)
      if (!acceptsDriver(p, from, wire)) throw Error('Choose an input for both strokes')
      setDriver(wire, from)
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
    Object.assign(node, companionTone, { name, follows: reference.id })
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

export function filterDepth(s, fx) {
  if (fx) {
    const value = s.val(fx, 'fm')
    if (fx.driver || value || s.targets.has(fx.id + '.fm')) return value
  }
  return 12
}

export function addFilterTarget(s, source, depth = filterDepth(s)) {
  const part = s.owners.get(source.id)
  if (!part?.sources.includes(source)) throw Error('Choose a source in this part')
  return processorChoice(s, part, 'Add filter FM', {}, (p, owner) => {
    const fx = insert(p, owner, 'filter', { fm: depth })
    setDriver(fx, source)
    return fx
  })
}

// a filter reads a source before its level. one source can colour several
// filters and still supply a pitch reference or another oscillator's input.
export function filterInputChoice(s, filter, source, depth = filterDepth(s, filter)) {
  const part = s.owners.get(filter.id)
  if (!part || !filterInputs(part).includes(filter))
    throw Error('Filter FM needs the main signal path')
  const make = source === 'new'
  if (source && !make && !part.sources.includes(source))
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
      if (read(p, fx, 'fm', scope) !== depth) write(p, fx, 'fm', depth, scope)
      setDriver(fx, node)
      return node
    },
    destination(s, filter)
  )
}

// A second recording shares the drawing and signal paths. Only the two
// players decide which hits to play. Each can still be edited on its own.
export function hitPairs(s, take) {
  const pairs = {}
  const part = s.owners.get(take.id)
  if (!part || part.sources.length >= limits.chain || take.kind !== 'take') return pairs
  if (s.val(take, 'clock') !== grainRead || s.val(take, 'gate') !== hitLaunch) return pairs
  const hand = hitSource(part, take)
  if (!hand) return pairs
  const outputs = wiresFrom(part, take).filter(
    (w) => connected(w, take, s.byId.get(w.to)) && s.val(w, 'on')
  )
  if (outputs.length + (part.wires?.length ?? 0) > limits.routes) return pairs

  const values = (m) =>
    Object.fromEntries(Object.keys(defs[m.kind]).map((key) => [key, s.val(m, key)]))
  const split = (name, key, value, settings) => (id) =>
    choice(s, part, name, (p, owner) => {
      const reader = addSource(p, owner, 'take', {
        ...values(take),
        name: unique(owner.sources, media.rows.get(id).name),
        triggerFrom: hand.id,
        asset: { id },
        ...settings
      })
      if (!reader.level && !outputs.length) reader.level = defs.take.level.initial
      for (const w of outputs) {
        const wire = addWire(p, owner, reader, lookup(p, w.to), values(w))
        s.localize(wire, owner.pad, p)
      }
      write(p, lookup(p, take.id), key, value, s.scopeFor(take))
      return s.localize(reader, owner.pad, p)
    })

  // Subdivide only this player's turn, including an existing subdivision.
  const first = s.val(take, 'first') + s.val(take, 'every')
  const every = s.val(take, 'every') * 2
  const rake = hand.kind === 'contact' && s.val(hand, 'clock')
  const timed = hand.kind === 'contact' && !rake
  const enough = !timed || s.val(hand, 'contacts').filter((p) => p.level).length >= first
  if (enough && first <= defs.take.first.max && every <= defs.take.every.max)
    pairs.alternate = split('Alternate hits', 'every', every, { first, every })
  if (rake && !s.val(hand, 'direction') && !s.val(take, 'direction'))
    pairs.returning = split('Separate strokes', 'direction', 1, { direction: 2 })
  return pairs
}

// A grain starts in its own part. A movement can reach any part on the
// same key, so audition the whole key when changing its clock.
export function hitChoice(s, source, target = 'take', home = s.recentPart) {
  const createInput = typeof source === 'string'
  const createTarget = typeof target === 'string'
  const kind = createTarget ? target : target.kind
  const clock = hitClocks[kind]
  const sender = createInput ? home : s.owners.get(source?.id)
  const part = clock || createTarget ? sender : s.owners.get(target.id)
  if (source && !(createInput ? impactSources.includes(source) : isImpactSource(source)))
    throw Error('Choose a hit source in the same part')
  if (!clock && (kind !== 'take' || !part || (!createInput && source && sender !== part)))
    throw Error('Choose a hit source and a Sample in the same part')
  return choice(s, clock ? null : part, source ? 'Connect hits' : 'Disconnect hits', (p) => {
    function newTarget() {
      if (!clock)
        return addSource(p, lookup(p, part.id), 'take', { clock: grainRead, gate: hitLaunch })
      const m = addMod(p, kind)
      if (kind === 'hold') m.input = 1
      if (kind === 'contour') {
        m.time = 180
        m.line.loop = 0
        m.line.held = [
          { at: 0, level: 1 },
          { at: 1, level: 0, bend: 32 }
        ]
      }
      return m
    }
    const reader = createTarget ? newTarget() : lookup(p, target.id)
    if (!source) {
      delete reader.triggerFrom
      return reader
    }
    const input = createInput ? addSource(p, lookup(p, part.id), source, { level: 0 }) : source
    reader.triggerFrom = input.id
    if (clock) reader[clock.key] = clock.value
    else if (!createTarget) {
      // The connection is shared. A stroke can still choose a different reader.
      const scope = s.scopeFor(target)
      if (read(p, reader, 'clock', scope) !== grainRead) write(p, reader, 'clock', grainRead, scope)
      if (read(p, reader, 'gate', scope) !== hitLaunch) write(p, reader, 'gate', hitLaunch, scope)
    }
    return reader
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

export function pasteSourceChoice(s, part, bundle, { target, mode, depth } = {}) {
  const name = bundle.sources[bundle.root].name
  return addingSource(s, part, target, 'Paste ' + name, (p, owner, receiver) => {
    const added = pasteSource(p, bundle, owner, receiver, mode)
    if (receiver && depth != null) {
      const wire = wireBetween(owner, added.node, receiver)
      write(p, wire, 'depth', depth, s.scopeFor(receiver))
    }
    return added
  })
}

// wiring belongs to the part. each stroke may play the same connection
// differently, so an existing wire needs only a parameter change.
export function feedChoice(s, source, target, { mode, move, depth } = {}) {
  const part = s.owners.get(source.id)
  if (
    !part?.sources.includes(source) ||
    (target && (!part.sources.includes(target) || !canFeed(part, source, target, mode)))
  )
    throw Error('Choose an independent oscillator in this part')
  if (mode != null && !audioLinks[mode]) throw Error('Choose an input type')

  const existing = target && wireBetween(part, source, target)
  let wire = move || existing
  if (!wire && target) wire = freeOutput(part, source)
  if (!wire && !target) {
    const outputs = wiresFrom(part, source)
    if (outputs.length === 1) wire = outputs[0]
  }
  if ((wire && !part.wires?.includes(wire)) || (!target && !wire))
    throw Error('Choose a connection')
  if (existing && existing !== wire) throw Error('Already connected')

  const to = target?.id || ''
  const scope = s.scopeFor(source)
  if (target && wire && !matchesOutlet(wire, source) && !acceptsDriver(s.p, source, wire))
    throw Error('Choose an input for both strokes')
  const action = target ? 'Connect source' : 'Disconnect source'
  const result = choice(s, part, action, (p, owner) => {
    if (!wire) {
      const from = owner.sources.find((m) => m.id === source.id)
      const receiver = owner.sources.find((m) => m.id === to)
      const options = inputSettings(source.kind, mode ?? 0, { depth }).wire
      return s.localize(addWire(p, owner, from, receiver, options), owner.pad, p)
    }
    const current = owner.wires.find((w) => w.id === wire.id)
    if (target) setDriver(current, source)
    current.to = to
    if (mode != null && read(p, current, 'link', scope) !== mode)
      write(p, current, 'link', mode, scope)
    if (depth != null && !move && read(p, current, 'depth', scope) !== depth)
      write(p, current, 'depth', depth, scope)
    return current
  })
  if (depth == null && wire?.from === source.id && wire.to === to && matchesOutlet(wire, source)) {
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

function processorChoice(s, target, action, place, make) {
  const owner = s.owners.get(target?.id)
  const { index, band, parallel, division, source, pin } = place
  const apply = (p) => {
    if (source && (parallel || band)) throw Error('Keep the modulation path in series')
    let at = insertTarget(p, target, source)
    if (at?.kind === 'parallel') {
      const lane = s.localize(chain.branch(p, at, place.input), owner?.pad, p)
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
  const route = destination(s, target)
  if (target?.kind === 'parallel' && (!s.val(target, 'on') || !s.val(target, 'mix'))) {
    // A muted split needs a tap on the new return. Its id exists only in the preview.
    route.before = {
      name: chain.branchName(s.p, target),
      tap: (p) => lookup(p, target.id).lanes.at(-1).id
    }
  }
  return choice(s, owner, action, apply, route)
}

export function imprintChoice(s, source, target, pair) {
  const settings = heldImprint(source, pair ?? target)
  return choice(
    s,
    null,
    target ? 'Replace tone' : 'Add Imprint',
    (p) =>
      target ? Object.assign(lookup(p, target.id), settings) : insert(p, null, 'imprint', settings),
    destination(s, target)
  )
}

export function copyImprint(source, pair) {
  const p = build('Imprint')
  return copyInsert(p, insert(p, null, 'imprint', heldImprint(source, pair)))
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

function pin(p, node, key, value, scope) {
  if (scope) return write(p, node, key, value, scope)
  node[key] = value
  for (const fields of Object.values(p.local)) delete fields[address(node, key)]
}

// At a dial, hear one input. At a source, hear one destination.
// Removing a multiplier must leave the movement underneath it playing.
export function listenRoute(s, link, from) {
  return preview(
    s,
    s.owners.get(link.to),
    (p) => {
      const peers = from ? paths(p, from) : incoming(p, link.to, link.key)
      const required = from ? upstream(p, [link.from, link.via]) : null
      for (const l of peers) {
        if (required?.has(l.to)) continue
        const pad = s.scope && s.padFor(l)
        const scope = pad && pad.id + s.scope
        const keep = l.id === link.id
        if (!keep && from && l.from !== from) pin(p, l, 'viaAmount', 0, scope)
        else pin(p, l, 'on', keep ? 1 : 0, scope)
      }
    },
    destination(s, s.byId.get(link.to))
  )
}

// Hold the chosen settings still while the rest of the patch keeps moving.
export function listenFixed(s, target, values) {
  const owner = s.owners.get(target.id)
  return preview(
    s,
    owner,
    (p) => {
      const m = lookup(p, target.id)
      pin(p, m, 'on', 1)
      for (const [key, value] of Object.entries(values)) pin(p, m, key, value)
      for (const link of incoming(p, m.id))
        if (Object.hasOwn(values, link.key)) pin(p, link, 'on', 0)
    },
    destination(s, target)
  )
}

// pin the sound of a position without changing the player's rotation.
export function listenPosition(s, source, key) {
  const cells = stepCells.slice(0, source.slots)
  if (source.kind !== 'variation') {
    return listenFixed(s, source, Object.fromEntries(cells.map((k) => [k, source[key]])))
  }
  return preview(s, null, (p) => {
    for (const row of variationRows(p, source)) {
      if (row.id === source.id) row.on = 1
      if (!row.on) continue
      const value = row[key]
      for (const cell of cells) row[cell] = value
    }
  })
}

export function listenAlone(s, target, values) {
  const trial = listenFixed(s, target, values)
  trial.monitor = target.id
  return trial
}

const drawings = {
  echo: { name: 'taps', keys: tapKeys },
  trails: { name: 'steps', keys: trailBands.map((b) => b.key) },
  eq: { name: 'curve', keys: eqBands.flatMap((b) => [b.shape, b.freq, b.gain, b.width]) },
  imprint: { name: 'tone', keys: ['morph', ...imprintBands.flatMap((b) => [b.key, b.to])] }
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
  let key = changes[0]?.[0]
  if (target.kind === 'echo') {
    const audible = delayTaps.filter((t) => values[t.level])
    key = audible.find((t) => values[t.tune])?.tune ?? audible[0]?.level
  }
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
    const values =
      source.kind === 'imprint'
        ? heldImprint(heldTone(source), target)
        : Object.fromEntries(shape.keys.map((k) => [k, source[k]]))
    const item = drawingChoice(s, target, name, values)
    if (!item.current) items.push(item)
  }
  return items
}

export { insertOptions, sendOptions } from './effect_recipes.js'

export function dryBranch(s, place) {
  return processorChoice(s, place.owner, 'Add dry branch', place, (_, lane) => lane)
}

export function insertChoice(s, target, option, place = {}, action = 'Add') {
  const settings = option === 'parallel' && place.division ? { type: place.division.type } : {}
  return processorChoice(s, target, action + ' ' + effectName(option), place, (p, at, index) =>
    addEffect(p, at, option, index, settings)
  )
}

export function pasteChoice(s, target, bundle, place) {
  return insertChoice(s, target, bundle, place, 'Paste')
}

// A move carries the existing processor's strokes. Otherwise moving a shared
// effect while editing B loses it on A, or a B-only insert adds dry signal to A.
function moveStrokes(s, p, { from, owner, inlet, input }, lane) {
  const pad = from.part?.pad
  if (!pad || pad !== s.owners.get(owner.id)?.pad) return
  // A mixer that still encloses the new branch supplies its own power.
  const common = new Set([owner])
  for (const step of chain.path(s.p, owner)) common.add(step.stage).add(step.lane)
  const active = (scope) => {
    const on = (m) => common.has(m) || read(p, m, 'on', scope)
    return Number(on(from.stage) && from.through.every(({ stage, lane }) => on(stage) && on(lane)))
  }

  lane.on = active()
  if (inlet && s.local) lane.input = inlet.input
  for (const scope of [pad + 'A', pad + 'B']) {
    write(p, lane, 'on', active(scope), scope)
    if (!inlet) continue
    const old = read(p, inlet, 'input', scope)
    if (scope === s.local) write(p, lane, 'input', input, scope)
    else if (old !== inlet.input) write(p, lane, 'input', old, scope)
  }
}

function branchMove(s, node, path) {
  const { owner: stage, newLane, from, empty } = path
  const prior = from.through.at(-1)
  const where = prior
    ? prior.stage.name + ' › ' + (feedbackPaths[prior.stage.kind] || prior.lane.name)
    : from.source?.name || from.part?.name || 'Shared'
  const old = empty ? ' · ' + empty.lane.name + ' ' + empty.state : ''
  const target = stage.name + ' › ' + newLane + old
  const name = 'Move ' + node.name + ' · ' + where + ' → ' + target

  const edit = processorChoice(s, stage, name, path, (p, lane) => {
    moveStrokes(s, p, path, lane)
    if (empty) {
      const left = lookup(p, empty.lane.id)
      left.on = empty.on
      for (const [scope, on] of empty.strokes) write(p, left, 'on', on, scope)
    }
    return chain.move(p, lookup(p, node.id), lane.fx, undefined, s.local)
  })
  return { ...edit, node, path, target, gap: path, current: () => false }
}

export function moveChoice(s, node, path) {
  if (path.newLane) return branchMove(s, node, path)
  const owner = s.owners.get(path.owner?.id)
  const order = chain.orderAt(s.p, path)
  const original = order.indexOf(node)
  const current = () => original === path.index

  // the picker shows gaps with the processor lifted out. a drop
  // still addresses the original order, like dragging on the strip.
  const gap = () => (original >= 0 && original < path.index ? path.index + 1 : path.index)
  const apply = (p) => {
    if (current()) return
    const target = insertTarget(p, path.owner, path.source)
    const to = path.source ? target : target?.fx || p.bus
    return chain.move(p, lookup(p, node.id), to, gap(), s.local)
  }
  const edit = choice(s, owner, 'Move ' + node.name, apply, destination(s, path.owner))
  return {
    ...edit,
    node,
    path,
    get gap() {
      return { ...path, index: gap() }
    },
    order: order.filter((m) => m !== node),
    current,
    commit: () => (current() ? undefined : edit.commit())
  }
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
      if (!owner || (s.solo && s.inSolo(owner))) trial.solo = s.solo
      if (s.monitor === m.id || (!path.before && contains(s.monitor))) trial.monitor = s.monitor
      return trial
    },
    commit: () => s.swapModule(m, kind)
  }
}
