import { echoLimit, liveSources, readsHits } from '../../knf/patch/catalog.js'
import { available } from './assignment.js'
import { chain } from './chain.js'
import { validate } from './material.js'
import { upstream } from './movements.js'
import { partEnabled, read, snapshot, soleTarget } from './patch.js'
import { repeat } from './repeat.js'
import { inputPath, liveInput } from './receive.js'

// keep a latched return in headphones if the candidate feeds it.
// a muted branch farther inside still needs its own pre-level tap.
export function destination(s, target) {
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
  const patch = snapshot(session.p)
  const part = owner && patch.parts.find((b) => b.id === owner.id)
  const item = apply(patch, part)
  const sources = part ? [part] : inputs(session, patch, group)
  const player = previewPlayer(session, patch, item)
  const padId =
    part?.pad ??
    player?.pad ??
    (sources.find((b) => b.pad === session.pad) || sources[0])?.pad ??
    session.pad
  const pad = patch.pads.find((d) => d.id === padId)
  const parts = sources.filter((b) => b.pad === padId)
  const monitor = before?.tap ? before.tap(patch) : before?.id
  const candidate = { patch: validate(patch), pad, parts, scope: session.scope, monitor }
  if (player) candidate.player = player
  const path = listenPath(session, candidate, item)
  if (path) candidate.path = path
  // A single press should reach the last tap, even on a two-second delay.
  if (item?.kind === 'echo') candidate.listenMs = echoLimit + 350
  return candidate
}

function previewPlayer(s, patch, item) {
  if (item?.kind === 'repeat') return repeat.player(s, patch, item)
  const reader =
    item?.kind === 'route'
      ? patch.mods.find(
          (m) => (m.id === item.from || m.id === item.via) && m.triggerFrom && readsHits(m)
        )
      : readsHits(item) && item
  if (reader) return patch.parts.find((b) => b.sources.some((m) => m.id === reader.triggerFrom))
}

// Audition a control through the parts that make and hear its signal.
// For a movement in between, follow a single output to its destination.
function listenPath(s, candidate, item) {
  if (!item) return
  const { patch, pad, parts } = candidate
  const link = item.kind === 'route'
  const sources = []
  function include(id) {
    const sender = s.byId.get(id)
    if (sender?.kind === 'pad') sources.push(sender)
    if (sender?.kind === 'part') sources.push(...inputPath(s, sender))
  }
  if (link) {
    if (!patch.mods.some((m) => m.kind === 'follower' && m.on && m.listen)) return
    const inputs = upstream(patch, [item.from, item.via], (l, target) =>
      l.on && target.on && available(s, target, l.key)
    )
    for (const m of patch.mods)
      if (inputs.has(m.id) && m.kind === 'follower' && m.on) include(m.listen)
  } else if (liveSources.includes(item.kind)) include(liveInput(item))
  else include(item.listen)
  if (!sources.length) return

  let to = link ? item.to : item.id
  while (patch.mods.some((m) => m.id === to)) {
    const next = soleTarget(patch, to)
    if (!next) break
    to = next.to
  }
  const owner = s.owners.get(to)
  const receiver = owner ?? (parts.length === 1 ? parts[0] : pad)
  if (receiver) sources.push(receiver)
  return sources
}

export function previewAt(s, target, apply, path = destination(s, target)) {
  const owner = s.owners.get(target.id)
  const trial = preview(s, owner, apply, path)

  // keep a solo or tap on this path. a monitor elsewhere could mask the edit.
  const contains = (id) => id && (id === owner?.id || id === owner?.pad)
  if (!owner || (s.solo && s.inSolo(owner))) trial.solo = s.solo
  if (s.monitor === target.id || (!path.before && contains(s.monitor))) trial.monitor = s.monitor
  return trial
}

export function choice(session, owner, name, apply, path) {
  return {
    before: path?.before,
    hear: () => preview(session, owner, apply, path),
    commit() {
      const phases = path?.phaseFrom && {}
      return session.edit(
        name,
        (p) => {
          const item = apply(p, owner)
          if (phases) phases[item.id] = path.phaseFrom
          return item
        },
        { phases }
      )
    }
  }
}
