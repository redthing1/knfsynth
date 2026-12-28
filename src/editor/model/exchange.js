import { canDrive, carries, defs, effectsFor, labels, synths } from '../../knf/patch/catalog.js'
import { clean } from './cleanup.js'
import { create } from './create.js'
import { chainNodes, incoming, partOf, unique } from './patch.js'

// the chooser and the actual edit ask the same question. a compatible
// control keeps its assignments. everything else stays with that model.
export function exchangePlan(p, part, m, kind) {
  const carriesKey = (key) => carries(m.kind, kind, key)
  const parked = incoming(p, m.id).filter((link) => !carriesKey(link.key))
  const disconnect = canDrive(m) && !canDrive({ kind })
  const inputs = disconnect ? part.sources.filter((o) => o.to === m.id) : []
  const output = disconnect && m.to ? part.sources.find((o) => o.id === m.to) : null
  const followers = disconnect ? part.sources.filter((o) => o.follows === m.id) : []
  return { carriesKey, disconnect, parked, inputs, output, followers }
}

function park(p, m, { carriesKey, parked, inputs, followers }) {
  const { variants, output, ...saved } = m
  const routes = new Set(parked.map((link) => link.id))
  if (routes.size) p.links = p.links.filter((link) => !routes.has(link.id))

  const locals = {}
  for (const [scope, fields] of Object.entries(p.local)) {
    for (const [field, value] of Object.entries(fields)) {
      const [id, key] = field.split('.')
      if ((id === m.id && !carriesKey(key)) || routes.has(id)) {
        const stroke = (locals[scope] ||= {})
        stroke[field] = value
        delete fields[field]
      }
    }
  }
  if (followers.length) saved.followers = followers.map((o) => o.id)
  return { ...saved, parked, locals, outgoing: inputs.map((o) => o.id) }
}

function restore(p, group, stored) {
  const { parked = [], locals = {}, outgoing = [], followers = [], ...settings } = stored
  for (const link of parked) if (!p.links.some((l) => l.id === link.id)) p.links.push(link)
  for (const [scope, fields] of Object.entries(locals))
    Object.assign((p.local[scope] ||= {}), fields)
  // another connection made while this model was away has priority.
  for (const id of outgoing) {
    const op = group.find((o) => o.id === id)
    if (op && !op.to) op.to = settings.id
  }
  for (const id of followers) {
    const op = group.find((o) => o.id === id)
    if (op && !op.follows) op.follows = settings.id
  }
  return settings
}

export function replace(p, m, kind) {
  if (kind === m.kind) return
  const part = partOf(p, m.id)
  const effects = effectsFor(part)
  const group = synths.includes(kind)
    ? part?.sources
    : effects.includes(kind) && effects.includes(m.kind)
      ? chainNodes(part?.fx || p.bus)
      : null
  if (!group?.includes(m)) throw Error('Cannot exchange these modules')

  const plan = exchangePlan(p, part, m, kind)
  const variants = m.variants || {}
  const stored = variants[kind]
  variants[m.kind] = park(p, m, plan)
  delete variants[kind]

  const settings = stored
    ? restore(p, group, stored)
    : kind === 'take' && part?.pad
      ? { track: 0 }
      : {}
  const { name = labels[kind], ...values } = settings
  const next = create(
    kind,
    m.id,
    unique(
      group.filter((x) => x !== m),
      name
    ),
    values
  )
  for (const key of Object.keys(defs[kind])) if (plan.carriesKey(key)) next[key] = m[key]
  if (canDrive(next) && canDrive(m)) {
    next.to = m.to
    if (m.follows) next.follows = m.follows
    else delete next.follows
  }
  if (m.output) next.output = m.output

  // keep references to the edited module valid through the exchange.
  for (const k of Object.keys(m)) delete m[k]
  Object.assign(m, next, { variants })
  clean(p)
}
