import {
  hitLaunch,
  hitClocks,
  hitFields,
  holdsStrength,
  isImpactSource,
  impactSources,
  limits,
  defs,
  grainRead,
  labels,
  readsHits
} from '../../knf/patch/catalog.js'
import { choice, destination } from './choices.js'
import { addMod, addSource } from './compose.js'
import { media } from './material.js'
import { addWire, connected, hitSource, wiresFrom } from './oscillators.js'
import { lookup, read, unique, write } from './patch.js'

export function hitSources(s, to) {
  const pad = s.owners.get(to)?.pad ?? s.pad
  return s.p.parts.filter((b) => b.pad === pad).flatMap((b) => b.sources.filter(isImpactSource))
}

// Starting at either end makes the same one-shot curve or strength reader.
function hitMovement(p, kind, name) {
  const m = addMod(p, kind, name)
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

function playHits(m, hand) {
  const clock = hitClocks[m.kind]
  m.triggerFrom = hand.id
  if (clock) m[clock.key] = clock.value
}

// Use the force of the hit that started the movement, even on alternate strokes.
export function hitStrength(s, link) {
  const source = s.byId.get(link.from)
  const hand = s.byId.get(source?.triggerFrom)
  if (!readsHits(source) || holdsStrength(source) || !isImpactSource(hand)) return
  const existing = s.p.mods.find(
    (m) =>
      m.triggerFrom === hand.id &&
      holdsStrength(m) &&
      m.on &&
      hitFields.every((key) => m[key] === source[key])
  )
  if (existing) return { existing }
  return {
    hand,
    create(p) {
      const reader = hitMovement(p, 'hold', 'Strength')
      playHits(reader, hand)
      for (const key of hitFields) reader[key] = source[key]
      return reader
    }
  }
}

// Audition the whole key. The hand can be a silent player in a different part.
export function hitResponse(s, hand, kind, to, key, amount) {
  if (!hitClocks[kind] || !hitSources(s, to).some((m) => m.id === hand?.id))
    throw Error('Choose a hit source on this key')
  const path = destination(s, s.byId.get(to))
  path.forPad = s.owners.get(hand.id).pad
  return choice(
    s,
    s.owners.get(to),
    'Connect ' + labels[kind],
    (p) => {
      const source = hitMovement(p, kind)
      playHits(source, hand)
      return s.newConnection(source, to, key, p, amount)
    },
    path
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
      return hitMovement(p, kind)
    }
    const reader = createTarget ? newTarget() : lookup(p, target.id)
    if (!source) {
      delete reader.triggerFrom
      return reader
    }
    const input = createInput ? addSource(p, lookup(p, part.id), source, { level: 0 }) : source
    playHits(reader, input)
    if (!clock && !createTarget) {
      // The connection is shared. A stroke can still choose a different reader.
      const scope = s.scopeFor(target)
      if (read(p, reader, 'clock', scope) !== grainRead) write(p, reader, 'clock', grainRead, scope)
      if (read(p, reader, 'gate', scope) !== hitLaunch) write(p, reader, 'gate', hitLaunch, scope)
    }
    return reader
  })
}
