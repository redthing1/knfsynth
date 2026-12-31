import { reunite } from './outlets.js'
import { defs, mixInputs, shapes } from '../../knf/patch/catalog.js'
import { canFollow } from './oscillators.js'
import { driverId, storedInputs } from './mod_path.js'
import { groupMixer, sendTargets, modules, partOf, signals, spec } from './patch.js'
import { repeat } from './repeat.js'
import { canHold } from './pattern_lane.js'
import { pruneLanes } from './automation.js'

// prune outputs first. their removal may retire modulation targets,
// stroke exceptions and fields on a saved strip in the same edit.
function outputs(p) {
  const main = new Set(groupMixer(p)?.lanes.map((m) => m.id))
  const valid = new Set(sendTargets(p).map((m) => m.id))
  for (const b of p.parts) {
    if (b.output && !main.has(b.output)) delete b.output
    const inputs = new Set(groupMixer(b)?.lanes.map((l) => l.id))
    for (const source of b.sources) {
      if (source.modFx?.length === 0) delete source.modFx
      if (source.output && !inputs.has(source.output)) delete source.output
      if (source.bandOutput && !inputs.has(source.bandOutput)) source.bandOutput = ''
      reunite(source)
      for (const v of Object.values(source.variants || {})) {
        if (v.bandOutput && !inputs.has(v.bandOutput)) delete v.bandOutput
      }
    }
    if (b.wires) {
      const sources = new Set(b.sources.map((m) => m.id))
      b.wires = b.wires.filter((w) => sources.has(w.from) && (!w.to || sources.has(w.to)))
      if (!b.wires.length) delete b.wires
    }
    if (!b.sends) continue
    b.sends = b.sends.filter(
      (m) =>
        valid.has(m.to) &&
        (m.from ? b.sources.some((source) => source.id === m.from) : m.to !== b.output)
    )
    if (!b.sends.length) delete b.sends
  }
}

export function clean(p, previousEngine) {
  outputs(p)
  const known = new Map(modules(p).map((m) => [m.id, m]))
  const src = new Set(signals(p, true).map((m) => m.id))
  for (const m of known.values()) {
    if (m.listen && !mixInputs.includes(known.get(m.listen)?.kind)) delete m.listen
    if (m.triggerFrom && !known.has(m.triggerFrom)) delete m.triggerFrom
  }
  for (const b of p.parts) {
    if (b.rule && known.get(b.rule)?.kind !== 'repeat') delete b.rule
    const sources = new Map(b.sources.map((m) => [m.id, m]))
    for (const plug of storedInputs(b)) {
      const input = sources.get(driverId(plug))
      if (plug.driver && !input) delete plug.driver
      if (plug.modTap === undefined) continue
      if (!input || (plug.modTap && !input.modFx?.some((m) => m.id === plug.modTap)))
        delete plug.modTap
    }
    for (const m of b.sources) {
      const take = m.kind === 'take' ? m : m.variants?.take
      if (take?.triggerFrom && !sources.has(take.triggerFrom)) delete take.triggerFrom
      if (m.follows && !canFollow(b, m, sources.get(m.follows))) delete m.follows
      for (const v of Object.values(m.variants || {})) {
        if (v.follows && !sources.has(v.follows)) delete v.follows
        if (v.followers) v.followers = v.followers.filter((id) => sources.has(id))
      }
    }
  }
  const connected = (l) => {
    if (!src.has(l.via)) l.via = ''
    return src.has(l.from)
  }
  p.links = p.links.filter((l) => connected(l) && !!defs[known.get(l.to)?.kind]?.[l.key]?.span)
  // A controller can be removed while its destination engine is parked.
  // Retire that connection and just its own stroke exceptions together.
  const saved = new Set()
  for (const m of known.values())
    for (const v of Object.values(m.variants || {})) {
      if (v.listen && !mixInputs.includes(known.get(v.listen)?.kind)) delete v.listen
      v.parked = v.parked.filter(connected)
      for (const r of v.parked) saved.add(r.id)
      for (const fields of Object.values(v.locals))
        for (const field of Object.keys(fields)) {
          const id = field.split('.')[0]
          if (id !== v.id && !saved.has(id)) delete fields[field]
        }
    }
  for (const l of p.links) known.set(l.id, l)
  pruneLanes(p, known, previousEngine)
  for (const [scope, locals] of Object.entries(p.local)) {
    for (const field of Object.keys(locals)) {
      const [id, k] = field.split('.'),
        m = known.get(id)
      const b = m && partOf(p, m.kind === 'route' ? m.to : id)
      if (!b?.pad || b.pad !== scope.slice(0, -1) || (!spec(p, m, k) && shapes[m.kind]?.key !== k))
        delete locals[field]
    }
    if (!Object.keys(locals).length) delete p.local[scope]
  }
  for (const ev of p.seq.events)
    for (const id of Object.keys(ev.holds)) if (!canHold(known.get(id))) delete ev.holds[id]
  for (const m of p.mods) {
    if (m.kind !== 'repeat') continue
    for (const step of m.grid) {
      if (!step.holds) continue
      for (const id of Object.keys(step.holds)) if (!canHold(known.get(id))) repeat.hold(step, id)
    }
  }
  if (p.views) {
    const ids = new Set([...known.keys(), ...saved])
    for (const v of p.views) v.fields = v.fields.filter((path) => ids.has(path.split('.')[0]))
    p.views = p.views.filter(
      (v) => v.fields.length && (!v.pad || p.pads.some((d) => d.id === v.pad))
    )
  }
}
