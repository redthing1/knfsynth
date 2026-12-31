import { audioLinks, filterEngines, modStop } from '../../knf/patch/catalog.js'
import { audioGraph, setOutlet } from './oscillators.js'
import { chainNodes, read } from './patch.js'

const clock = (p, plug, scope) =>
  plug.kind === 'wire' && audioLinks[read(p, plug, 'link', scope)].clock

// Sync follows the raw clock, leaving the saved tap for the other modes.
export function modCount(p, source, plug, scope = '') {
  if (clock(p, plug, scope)) return 0
  const stop = modStop(source, plug.modTap)
  return stop < 0 ? source.modFx?.length || 0 : stop
}

export function modPrefix(p, source, plug, scope = '') {
  const stages = source.modFx || []
  const count = modCount(p, source, plug, scope)
  return count === stages.length ? stages : stages.slice(0, count)
}

export function modTaps(source) {
  const stages = source.modFx || []
  return [
    { tap: '', count: 0 },
    ...stages.map((stage, i) => ({ tap: stage.id, stage, count: i + 1 })),
    { tap: undefined, count: stages.length }
  ]
}

// Only the signal path can take filter FM. A filter on the driver's
// own processing chain would read the very signal it is producing.
export function filterInputs(part) {
  return chainNodes(part.fx).filter((fx) => filterEngines.includes(fx.kind))
}

export function modOutputs(p, part, scope) {
  const outputs = new Map()
  function connect(id, target) {
    if (!outputs.has(id)) outputs.set(id, [])
    outputs.get(id).push(target)
  }
  for (const { wire } of audioGraph(part).edges) {
    if (!clock(p, wire, scope)) connect(wire.from, wire)
  }
  for (const fx of filterInputs(part)) if (fx.driver) connect(fx.driver, fx)
  return outputs
}

export const modTargets = (p, part, source, scope = '') =>
  modOutputs(p, part, scope).get(source.id) || []

export function setTap(plug, tap) {
  if (tap === undefined) delete plug.modTap
  else plug.modTap = tap
}

const driverKey = (plug) => (plug.kind === 'wire' ? 'from' : 'driver')
export const driverId = (plug) => plug[driverKey(plug)]

export function setDriver(plug, source) {
  const key = driverKey(plug)
  const id = source?.id
  if (plug.kind === 'wire') setOutlet(plug, source)
  if (plug[key] === id) return
  if (id) plug[key] = id
  else delete plug[key]
  delete plug.modTap
}

// a parked filter or disconnected wire can still own a tap.
export function* storedInputs(part) {
  yield* part.wires || []
  for (const fx of chainNodes(part.fx)) {
    yield fx
    if (fx.variants) yield* Object.values(fx.variants)
  }
}
