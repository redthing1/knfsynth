import { defs } from '../../knf/patch/catalog.js'
import { lfoClock } from './lfo.js'
import { clamp } from './patch.js'

export const canHold = (m) => m?.kind === 'macro' || m?.kind === 'lfo'
export const atStrike = (m) => canHold(m) && (m.kind === 'macro' || lfoClock(m) === 'strike')

export const velocityLane = { id: 'velocity', name: defs.event.v.name }
export const pitchLane = { id: 'pitch', name: defs.event.pitch.name }
export const strikeKey = (pad, e) => clamp(pad.note + e.pitch, 0, 127)

export function performanceLanes(p) {
  const lanes = [velocityLane]
  if (p.pads.length) lanes.push(pitchLane)
  return [...lanes, ...p.mods.filter(atStrike)]
}

// Until the player chooses a lane, reveal the phrase on pitched rows.
export function defaultLane(p, pad, lanes) {
  if (pad && p.seq.events.some((e) => e.pad === pad && e.pitch)) return pitchLane
  return lanes.find((m) => m.kind === 'lfo') ?? velocityLane
}

// group by the written step so a strummed chord stays together when shifted.
const compare = {
  high: (a, b) => a.key > b.key,
  low: (a, b) => a.key < b.key,
  accent: (a, b) => a.v > b.v || (a.v === b.v && a.offset < b.offset)
}

export function noteLane(events, mode, key) {
  if (mode === 'pitch') return events.filter((e) => e.key === key)
  if (!Object.hasOwn(compare, mode)) return events
  const prefer = compare[mode]
  const byStep = new Map()
  for (const e of events) {
    const other = byStep.get(e.step)
    if (!other || prefer(e, other)) byStep.set(e.step, e)
  }
  return [...byStep.values()]
}

// Take one note per step, including its own timing and accent.
export function patternLines({ seq, pads }, mode = 'accent') {
  const lanes = pads.length
    ? pads.map((d) => ({ name: d.name, events: seq.events.filter((e) => e.pad === d.id) }))
    : [{ name: 'Rhythm', events: seq.events }]
  for (const lane of lanes)
    lane.events = noteLane(lane.events, mode).sort((a, b) => a.step - b.step)
  return lanes
}
