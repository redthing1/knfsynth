import {
  audioLinks,
  defs,
  feedbackPaths,
  fields,
  labels,
  modStop,
  clockedSteps,
  variationModes,
  stepCells,
  eqBands,
  imprintBands,
  trailBands,
  delayTaps,
  tapKeys
} from '../../knf/patch/catalog.js'
import { same } from './changes.js'
import { chain, insert } from './chain.js'
import { build } from './create.js'
import { roomRhythm, rhythmLevels } from './tap_rhythm.js'
import { addEffect, addWetReturn, effectName } from './effect_recipes.js'
import { addMod, addSource, blendResponse, multiplyVia, processResponse } from './compose.js'
import { groups } from './groups.js'
import { stepScale, startSteps } from './step_scale.js'
import { heldImprint, heldTone } from './imprint.js'
import { driverId, filterInputs, setDriver, setTap } from './mod_path.js'
import { upstream } from './movements.js'
import { forStroke } from './selection.js'
import { replace, exchangePlan } from './exchange.js'
import { address, copy, incoming, lookup, paths, read, unique, write } from './patch.js'
import {
  acceptsDriver,
  addWire,
  canFeed,
  companionTone,
  freeOutput,
  matchesOutlet,
  canFollow,
  inputSettings,
  wireBetween,
  wiresFrom
} from './oscillators.js'
import { inputPath } from './receive.js'
import { choice, destination, preview, previewAt } from './preview.js'
import { variationRows } from './variation.js'
import { addTone, copyInsert, pasteSource } from './transfer.js'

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
    const link = lookup(p, existing.id)
    if (!current) write(p, link, 'on', 1, s.scopeFor(existing))
    return link
  }
  return {
    current,
    hear: () => previewAt(s, s.byId.get(to), apply),
    commit: () => s.connect(from, to, key)
  }
}

export function connectMovement(s, source, to, key, p, amount) {
  const link = s.newConnection(source, to, key, p, amount)
  startSteps(s, source, link)
  return link
}

export function modulationChoice(s, kind, to, key, amount, input) {
  return choice(
    s,
    s.owners.get(to),
    'Connect ' + labels[kind],
    (p, part) => {
      const source = s.newMovement(kind, input ?? part, p)
      if (kind === 'variation' && !s.kit) {
        source.order = Object.keys(variationModes).indexOf('held')
        source.slots = 4
      }
      return connectMovement(s, source, to, key, p, amount)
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

export function responseChoice(s, link, name, kind, drawing) {
  const scale = drawing && kind === 'steps' && stepScale(s, link)
  return choice(
    s,
    s.owners.get(link.to),
    name,
    (p) => processResponse(p, lookup(p, link.id), kind, drawing, scale),
    destination(s, s.byId.get(link.to))
  )
}

export function blendChoice(s, link, other, mix) {
  return choice(
    s,
    s.owners.get(link.to),
    'Blend movements',
    (p) => blendResponse(p, lookup(p, link.id), other, mix),
    destination(s, s.byId.get(link.to))
  )
}

export function scalingChoice(s, link, factor, multiply = false) {
  return choice(
    s,
    s.owners.get(link.to),
    'Scale modulation',
    (p) => {
      const route = lookup(p, link.id)
      const id = typeof factor === 'function' ? factor(p).id : factor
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

function addingSource(s, part, target, title, make, path) {
  const apply = (p, owner) => {
    const receiver = target && owner.sources.find((m) => m.id === target.id)
    if (target && !receiver) throw Error('Choose an oscillator in the same part')
    const { node, sources } = make(p, owner, receiver)
    for (const source of sources) s.localize(source, owner.pad, p)
    return node
  }
  return choice(s, part, title, apply, path)
}

export function sourceChoice(s, part, kind, { target, mode = 0, depth, settings } = {}) {
  if (target) return extensionChoice(s, part, target, kind, { input: true, mode, depth })
  return addingSource(s, part, null, 'Add ' + labels[kind], (p, owner) => {
    const node = addSource(p, owner, kind, settings)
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
  const opposed = mode === 'invert'
  const twin = mode === 'twin'
  const title = opposed ? 'Add inverted voice' : twin ? 'Add detuned voice' : 'Add sub oscillator'
  const make = (p, owner, reference) => {
    const name = unique(owner.sources, opposed ? 'Mirror' : twin ? 'Twin' : 'Sub')
    const scope = s.scopeFor(reference) ? s.scope : 'both'
    const node =
      mode === 'sine'
        ? addSource(p, owner, 'osc', { shape: 0 })
        : addTone(p, owner, reference, scope, opposed)
    if (!opposed) {
      Object.assign(node, companionTone)
      if (twin) node.offsetHz = 0.8
      else node.pitch = -12
    }
    node.name = name
    node.follows = reference.id
    return { node, sources: [node] }
  }
  return addingSource(s, part, parent, title, make, opposed ? { phaseFrom: parent.id } : undefined)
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

function insertTarget(p, owner, part, { source, band }) {
  if (source && !owner?.sources?.includes(source)) throw Error('Choose a source in this part')
  const target = source || owner
  if (!target) return
  const node = lookup(p, target.id)
  if (!node) throw Error('Choose an insert path')
  if (part?.sources.includes(owner)) {
    if (band ? node.bandOutput : node.output) throw Error('Choose the existing source path')
    const b = lookup(p, part.id)
    return band ? groups.addBand(p, b, node) : groups.addSources(p, b, [node])
  }
  return node
}

function addBeside(s, p, owner, { beside, division }, make) {
  const original = lookup(p, beside.id)
  if (!chain.orderAt(p, { owner }).includes(original))
    throw Error('Choose a processor on this path')

  // The other stroke must keep hearing the original at full level.
  // Only the new branch and an optional input split belong to this stroke.
  const scope = s.scopeFor(beside)
  const stage = division
    ? chain.isolate(p, original, { type: division.type, input: 3 - division.input }, scope)
    : chain.split(p, original)
  const lane = stage.lanes[1]
  const added = make(p, lane)
  if (!division && added !== lane) write(p, lane, 'level', chain.branchLevel, scope)
  return added
}

function processorChoice(s, target, action, place, make) {
  const owner = s.owners.get(target?.id)
  const { index, band, parallel, division, source, pin } = place
  const apply = (p) => {
    if (source && (parallel || band)) throw Error('Keep the modulation path in series')
    const at = insertTarget(p, target, owner, place)
    if (at?.kind === 'parallel') {
      const lane = s.localize(chain.branch(p, at, place.input), owner?.pad, p)
      return make(p, lane, index)
    }
    if (place.beside) return addBeside(s, p, at, place, make)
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

function settingTrial(s, target, settings, apply) {
  const { id, kind } = target
  let node
  const trial = previewAt(s, target, (p) => {
    node = lookup(p, id)
    apply(p, node)
  })

  // the signal graph is unchanged. keep the exact output in headphones,
  // including a single unison member or an isolated harmonic group.
  if (trial.monitor && trial.monitor === s.monitor && s.band) {
    trial.band = s.band
    trial.index = s.monitorIndex
  }

  // meters only send moving values. fill the gaps from the audition,
  // keeping the host frame intact and leaving actual modulation on top.
  const ports = Object.keys(settings).map((key) => [key, fields[kind].indexOf(key)])
  trial.frame = (info) => {
    const values = info.controls[id]?.slice() ?? []
    for (const [key, i] of ports) values[i] ??= read(trial.patch, node, key, info.scope)
    return { ...info, controls: { ...info.controls, [id]: values } }
  }
  return trial
}

export function pin(p, node, key, value, scope) {
  if (scope) return write(p, node, key, value, scope)
  node[key] = value
  for (const fields of Object.values(p.local)) delete fields[address(node, key)]
}

function previewRoute(s, link, edit) {
  return preview(
    s,
    s.owners.get(link.to),
    (p) => {
      const set = (l, key, value) => {
        const pad = s.scope && s.padFor(l)
        pin(p, l, key, value, pad && pad.id + s.scope)
      }
      edit(p, set)
      return lookup(p, link.id)
    },
    destination(s, s.byId.get(link.to))
  )
}

// Keep the same player and detector path for the reference and isolated input.
export function listenInputs(s, link, mode) {
  return previewRoute(s, link, (p, set) => {
    if (mode === 'full') return
    for (const l of incoming(p, link.to, link.key)) {
      set(l, 'on', mode === 'only' && l.id === link.id ? 1 : 0)
    }
  })
}

export function listenRoute(s, link, from, mode = 'only') {
  if (!from) return listenInputs(s, link, mode)

  // Keep dependencies of an isolated target. Removing a multiplier
  // leaves the movement underneath it playing at its unscaled depth.
  return previewRoute(s, link, (p, set) => {
    if (mode === 'full') return
    const required = mode === 'only' && upstream(p, [link.from, link.via])
    for (const l of paths(p, from)) {
      if (required && required.has(l.to)) continue
      const keep = mode === 'only' && l.id === link.id
      if (!keep && l.from !== from) set(l, 'viaAmount', 0)
      else set(l, 'on', keep ? 1 : 0)
    }
  })
}

export function listenSettings(s, target, settings) {
  const scope = s.scopeFor(target)
  return settingTrial(s, target, settings, (p, node) => {
    for (const [key, value] of Object.entries(settings)) write(p, node, key, value, scope)
  })
}

// hold the chosen settings still while the rest of the patch keeps moving.
export function listenFixed(s, target, values, { enable = true } = {}) {
  return settingTrial(s, target, values, (p, m) => {
    if (enable) pin(p, m, 'on', 1)
    for (const [key, value] of Object.entries(values)) pin(p, m, key, value)
    for (const link of incoming(p, m.id)) {
      if (Object.hasOwn(values, link.key)) pin(p, link, 'on', 0)
    }
  })
}

// Direct level is downstream of every modulation tap. Switching off just
// the wire leaves the other receivers and the sender's own mix intact.
export function listenConnection(s, source, plug, choice) {
  let trial
  if (choice === 'direct') trial = listenFixed(s, source, { level: 0 }, { enable: false })
  else if (choice === 'link') {
    const setting = plug.kind === 'wire' ? 'on' : 'fm'
    trial = listenFixed(s, plug, { [setting]: 0 }, { enable: false })
  } else trial = listenSettings(s, source, {})

  trial.path = inputPath(s, source)
  trial.monitor = choice === 'source' ? source.id : ''
  trial.band = ''
  trial.index = 0
  return trial
}

// pin the sound of a position without changing the player's rotation.
export function listenPosition(s, source, key, value = source[key]) {
  const cells = stepCells.slice(0, source.slots)
  if (source.kind !== 'variation') {
    const values = Object.fromEntries(cells.map((k) => [k, value]))
    if (clockedSteps(source)) values.clock = 0
    return listenFixed(s, source, values)
  }
  return preview(s, null, (p) => {
    for (const row of variationRows(p, source)) {
      if (row.id === source.id) row.on = 1
      if (!row.on) continue
      const held = row.id === source.id ? value : row[key]
      for (const cell of cells) row[cell] = held
    }
  })
}

// keep the strike identical across a pad comparison. in particular, a
// missing velocity layer must not send the remaining layers a louder note.
export function listenLayer(s, part, omit = false) {
  const trial = preview(s, part, (patch, owner) => {
    if (omit) pin(patch, owner, 'on', 0)
  })
  return { ...trial, parts: [], solo: part && !omit ? part.id : trial.pad.id }
}

export function listenAlone(s, target, values) {
  const trial = listenFixed(s, target, values)
  return { ...trial, monitor: target.id, band: '', index: 0 }
}

// borrow an effect drawing. its receiver keeps the clock and assignments.
const drawings = {
  echo: { name: 'taps', keys: tapKeys },
  trails: { name: 'steps', keys: trailBands.map((b) => b.key) },
  eq: { name: 'curve', keys: eqBands.flatMap((b) => [b.shape, b.freq, b.gain, b.width]) },
  imprint: { name: 'tone', keys: ['morph', ...imprintBands.flatMap((b) => [b.key, b.to])] }
}

export function drawingChoice(s, target, name, values) {
  const scope = s.scopeFor(target)
  const owner = s.owners.get(target.id)
  // A calculated drawing can round differently across engines after a save.
  const changes = Object.entries(values).filter(([k, value]) => {
    const prior = s.val(target, k)
    if (typeof value !== 'number' || typeof prior !== 'number') return !same(prior, value)
    return Math.abs(prior - value) > 4 * Number.EPSILON * Math.max(1, Math.abs(value))
  })
  const apply = (p) => {
    const m = lookup(p, target.id)
    for (const [k, value] of changes) write(p, m, k, value, scope)
    return m
  }
  let key = changes[0]?.[0]
  if (target.kind === 'echo') {
    const audible = delayTaps.filter((t) => values[t.level])
    if (audible.length) key = audible.find((t) => values[t.tune])?.tune ?? audible[0].level
    else key ??= Object.keys(values)[0]
  }
  return {
    name,
    key,
    current: !changes.length,
    choice: choice(s, owner, name, apply, destination(s, target))
  }
}

export function drawingChoices(s, target, bundle) {
  if (target.kind === 'echo' && bundle?.processor?.kind === 'room') {
    const rhythm = roomRhythm(bundle.processor)
    if (!rhythm) return []
    const edit = drawingChoice(s, target, 'Paste reflections', rhythmLevels(rhythm))
    return edit.current ? [] : [edit]
  }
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

// A drop points between two nodes still on screen. The picker and its
// preview address the same gap with the moving node lifted out.
export function moveToGap(s, node, place) {
  if (place.newLane) return branchMove(s, node, place)
  const order = chain.orderAt(s.p, place)
  const original = order.indexOf(node)
  const gap = place.index ?? order.length
  const index = gap - Number(original >= 0 && original < gap)
  return moveChoice(s, node, { ...place, index })
}

export function moveChoice(s, node, path) {
  if (path.newLane) return branchMove(s, node, path)
  const owner = s.owners.get(path.owner?.id)
  const order = chain.orderAt(s.p, path)
  const original = order.indexOf(node)
  const current = () => original === path.index

  const gap = () => (original >= 0 && original < path.index ? path.index + 1 : path.index)
  const apply = (p) => {
    if (current()) return
    const part = s.owners.get(node.id)
    const scope = chain.sourceScope(s.p, part, node, path)
    const lane = scope && lookup(p, scope.id)
    if (lane && path.owner !== part) {
      groups.setMembers(p, lane, [lookup(p, path.owner.id)])
      return lookup(p, node.id)
    }

    const target = insertTarget(p, path.owner, owner, path)
    const to = path.source ? target : target?.fx || p.bus
    const moved = chain.move(p, lookup(p, node.id), to, gap(), s.local)
    if (lane) groups.remove(p, lane)
    if (path.pin) setTap(lookup(p, path.pin.id), moved.id)
    return moved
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

export function exchangeChoice(s, m, kind, shape) {
  const path = destination(s, m)
  const owner = s.owners.get(m.id)
  function apply(p) {
    const node = lookup(p, m.id)
    replace(p, node, kind)
    shape?.(p, node)
    return node
  }
  return {
    ...exchangePlan(s.p, owner, m, kind),
    before: path.before,
    hear: () => previewAt(s, m, apply, path),
    commit() {
      if (kind !== m.kind) return s.edit('Swap ' + m.name, apply, { swapped: m.id })
    }
  }
}
