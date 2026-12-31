import {
  isAudioDriver,
  isOscillator,
  carries,
  defs,
  effectsFor,
  feedbackPaths,
  labels,
  modEffects,
  synths
} from '../../knf/patch/catalog.js'
import { audioGraph } from './oscillators.js'
import { separated } from './outlets.js'
import { clean } from './cleanup.js'
import { chain } from './chain.js'
import { create } from './create.js'
import { setDriver, setTap } from './mod_path.js'
import { incoming, insertNodes, partOf, unique } from './patch.js'

// the chooser and the actual edit ask the same question. a compatible
// control keeps its assignments. everything else stays with that model.
export function exchangePlan(p, part, m, kind) {
  const carriesKey = (key) => carries(m.kind, kind, key)
  const parked = incoming(p, m.id).filter((link) => !carriesKey(link.key))
  const disconnect = isOscillator(m) && !isOscillator({ kind })
  const parkAudio = isAudioDriver(m) && !isAudioDriver({ kind })
  const wires =
    disconnect || parkAudio
      ? audioGraph(part).edges.filter(({ from, to }) => from === m || to === m)
      : []
  const followers = disconnect ? part.sources.filter((o) => o.follows === m.id) : []
  const band = kind !== m.kind && separated(m)
  const driver = m.driver && !carriesKey('fm') ? part?.sources.find((o) => o.id === m.driver) : null
  return { carriesKey, disconnect, parked, wires, followers, band, driver }
}

function moveLocals(from, to, slot, controls, routes) {
  for (const [scope, fields] of Object.entries(from)) {
    for (const [field, value] of Object.entries(fields)) {
      const [id, key] = field.split('.')
      if (id === slot ? controls(key) : routes.has(id)) {
        const stroke = (to[scope] ||= {})
        stroke[field] = value
        delete fields[field]
      }
    }
    if (!Object.keys(fields).length) delete from[scope]
  }
}

function park(p, m, { carriesKey, parked, followers }) {
  const { variants, output, modFx, ...saved } = m
  const routes = new Set(parked.map((link) => link.id))
  if (routes.size) p.links = p.links.filter((link) => !routes.has(link.id))

  const locals = {}
  moveLocals(p.local, locals, m.id, (key) => !carriesKey(key), routes)
  if (followers.length) saved.followers = followers.map((o) => o.id)
  return { ...saved, parked, locals }
}

// a shared control sleeps with the last engine that used it. collect it
// even if we return through a different engine. dormant models are complete
// documents, so leave their unused ports at the catalog default.
function takeControls(target, saved, live) {
  const shared = (key) => carries(saved.kind, target.kind, key)
  for (const [key, port] of Object.entries(defs[saved.kind])) {
    if (!shared(key)) continue
    if (live || saved[key] !== port.initial) target[key] = saved[key]
    saved[key] = port.initial
  }

  const routes = new Set()
  saved.parked = saved.parked.filter((link) => {
    if (!shared(link.key)) return true
    target.parked.push(link)
    routes.add(link.id)
    return false
  })
  moveLocals(saved.locals, target.locals, saved.id, shared, routes)

  if (shared('fm') && saved.driver) {
    target.driver = saved.driver
    setTap(target, saved.modTap)
    setDriver(saved)
  }
  if (!isOscillator(target) || !isOscillator(saved)) return
  if (live || saved.follows) target.follows = saved.follows
  if (saved.followers) (target.followers ||= []).push(...saved.followers)
  delete saved.followers
  delete saved.follows
}

function restore(p, group, stored) {
  const { parked = [], locals = {}, followers = [], ...settings } = stored
  for (const link of parked) if (!p.links.some((l) => l.id === link.id)) p.links.push(link)
  for (const [scope, fields] of Object.entries(locals))
    Object.assign((p.local[scope] ||= {}), fields)
  // another connection made while this model was away has priority.
  for (const id of followers) {
    const op = group.find((o) => o.id === id)
    if (op && !op.follows) op.follows = settings.id
  }
  return settings
}

export function replace(p, m, kind) {
  if (kind === m.kind) return
  const part = partOf(p, m.id)
  const effects = chain.modSource(part, m) ? modEffects : effectsFor(part)
  const group = synths.includes(kind)
    ? part?.sources
    : effects.includes(kind) && effects.includes(m.kind)
      ? insertNodes(part || p)
      : null
  if (!group?.includes(m)) throw Error('Cannot exchange these modules')

  const plan = exchangePlan(p, part, m, kind)
  const variants = m.variants || {}
  const target = variants[kind] || { kind, id: m.id, parked: [], locals: {} }
  // Outside a feedback loop the same processors follow the replacement once.
  // Keep their identities, automation and connections in the live chain.
  if (feedbackPaths[m.kind] && m.fx?.length) {
    if (feedbackPaths[kind]) target.fx = m.fx.splice(0)
    else {
      const { fx, index } = chain.locate(p, m)
      fx.splice(index + 1, 0, ...m.fx.splice(0))
    }
  }
  if (!variants[kind] && kind === 'take' && part?.pad) target.track = 0
  delete variants[kind]

  const saved = park(p, m, plan)
  for (const other of Object.values(variants)) takeControls(target, other, false)
  takeControls(target, saved, true)
  variants[m.kind] = saved
  const { name = labels[kind], ...values } = restore(p, group, target)
  const next = create(
    kind,
    m.id,
    unique(
      group.filter((x) => x !== m),
      name
    ),
    values
  )
  if (!next.follows) delete next.follows
  if (m.output) next.output = m.output
  if (m.modFx) next.modFx = m.modFx

  // keep references to the edited module valid through the exchange.
  for (const k of Object.keys(m)) delete m[k]
  Object.assign(m, next, { variants })
  clean(p, saved)
}
