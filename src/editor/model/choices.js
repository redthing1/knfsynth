import { audioLinks, effectsFor, labels } from '../../knf/patch/catalog.js'
import { chain, insert } from './chain.js'
import { build } from './create.js'
import { addSource } from './compose.js'
import { groups } from './groups.js'
import { replace, exchangePlan } from './exchange.js'
import { copy, lookup, partEnabled, read, unique, write } from './patch.js'
import { canFeed, canFollow, inputSettings } from './oscillators.js'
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
  const settings = target ? inputSettings(kind, mode) : {}
  return addingSource(s, part, target, 'Add ' + labels[kind], (p, owner, receiver) => {
    const node = addSource(p, owner, kind, settings, receiver)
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

// a filter reads a source before its level. one source can colour several
// filters and still supply a pitch reference or another oscillator's input.
export function filterInputChoice(s, filter, source) {
  const part = s.owners.get(filter.id)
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
        delete fx.driver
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
      fx.driver = node.id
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

export function pasteSourceChoice(s, part, bundle, target, mode) {
  const name = bundle.sources[bundle.root].name
  return addingSource(s, part, target, 'Paste ' + name, (p, owner, receiver) =>
    pasteSource(p, bundle, owner, receiver, mode)
  )
}

// wiring belongs to the part. each stroke may play the same connection
// differently, so an existing wire needs only a parameter change.
export function feedChoice(s, source, target, mode) {
  const part = s.owners.get(source.id)
  if (
    !part?.sources.includes(source) ||
    (target && (!part.sources.includes(target) || !canFeed(part, source, target)))
  )
    throw Error('Choose another oscillator in the same part')
  if (mode != null && !audioLinks[mode]) throw Error('Choose an input type')

  const to = target?.id || ''
  const scope = s.scopeFor(source)
  const name = target ? 'Connect oscillator' : 'Disconnect oscillator'
  const wire = choice(s, part, name, (p, owner) => {
    const m = owner.sources.find((node) => node.id === source.id)
    m.to = to
    if (mode != null && read(p, m, 'link', scope) !== mode) write(p, m, 'link', mode, scope)
  })
  if (source.to === to) {
    wire.commit = () => {
      if (mode != null) s.update(source, 'link', mode)
    }
  }
  return wire
}

function processorChoice(s, target, action, { index, band, parallel }, make) {
  const owner = s.owners.get(target?.id)
  const apply = (p) => {
    let at = target && lookup(p, target.id)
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
      const split = insert(p, at, 'parallel', {}, index)
      s.localize(split, owner?.pad, p)
      return make(p, split.lanes[1])
    }
    return s.localize(make(p, at, index), owner?.pad, p)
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

export function insertOptions(part, slots) {
  if (slots <= 0) return []
  const options = [...effectsFor(part)]
  if (!part) {
    const sound = shimmer()
    if (chain.accepts(part, slots, chain.requirements(sound.processor)))
      options.splice(options.indexOf(sound.processor.kind) + 1, 0, sound)
  }
  return options
}

export function insertChoice(s, target, option, place = {}) {
  if (option.processor) return pasteChoice(s, target, option, place, 'Add')
  return processorChoice(s, target, 'Add ' + labels[option], place, (p, at, index) =>
    insert(p, at, option, {}, index)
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
    const fx = path.owner ? lookup(p, path.owner.id).fx : p.bus
    return chain.move(p, lookup(p, node.id), fx, path.index, s.local)
  }
  return choice(s, owner, 'Move ' + node.name, apply, destination(s, path.owner))
}

export function exchangeChoice(s, m, kind) {
  const path = destination(s, m)
  const owner = s.owners.get(m.id)
  return {
    ...exchangePlan(s.p, owner, m, kind),
    before: path.before,
    hear: () => preview(s, owner, (p) => replace(p, lookup(p, m.id), kind), path),
    commit: () => s.swapModule(m, kind)
  }
}
