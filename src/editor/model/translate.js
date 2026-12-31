import { math } from '../../host/wasm/module.js'
import { limits, defs, keyRoles } from '../../knf/patch/catalog.js'
import { addEvent, clean, addPad } from './compose.js'
import { choke } from './choke.js'
import { upstream } from './movements.js'
import { validate } from './material.js'
import { copy, clamp, incoming, flattenStroke, chainNodes, modules, uid } from './patch.js'

// Change the playing surface by making ordinary, independent patches. No
// special playback mode or link back to the former instrument is required.
function audition(p, root, pad = '') {
  const other = root <= 96 ? root + 12 : root - 12
  p.seq.steps = 8
  delete p.seq.meter
  p.seq.events = []
  addEvent(p, 0, { key: root, pad, v: 108, hold: 2 })
  addEvent(p, 4, { key: pad ? root : other, pad, alt: !!pad, v: 108, hold: 2 })
}

// keep the player's timing and velocity controls on saved strips across the change.
function moveTouch(view, pad, toKeys) {
  const main = ['main.restrike', 'main.cutAt']
  const local = [pad.id + '.' + choke.time(pad), pad.id + '.cutAt']
  const [from, to] = toKeys ? [local, main] : [main, local]

  const paths = view.fields.map((path) => {
    const slot = from.indexOf(path)
    return slot < 0 ? path : to[slot]
  })
  view.pad = toKeys ? '' : pad.id
  view.fields = [...new Set(paths)]
}

// A pad becomes the full pre-FX mix in Voice, and vice versa. Keep
// parked processors wired to the same group when the surface changes.
function retargetMix(p, from, to) {
  const inputs = new Set([p.main.id, ...p.pads.map((d) => d.id), ...p.parts.map((b) => b.id)])
  for (const node of [...p.mods, ...chainNodes(p.bus)]) {
    for (const m of [node, ...Object.values(node.variants || {})]) {
      if (m.listen === from) m.listen = to
      // A missing external detector must stay silent. Falling back to
      // Self would let a pad duck itself when played alone.
      else if (m.listen && !inputs.has(m.listen) && m.kind !== 'follower') m.listen = ''
    }
  }
}

function asVoice(source, pad, alt) {
  const p = copy(source)
  const d = p.pads.find((d) => d.id === pad)
  if (!d) throw Error('Choose a pad first')
  const scope = pad + (alt ? 'B' : 'A')
  p.device = 'Voice'
  p.name = (d.name + ' · ' + (alt ? d.alt : d.main)).slice(0, limits.name)
  p.pads = []
  p.parts = p.parts.filter((b) => b.pad === pad)
  const parked = flattenStroke([...modules(p), ...p.links], scope, p.local[scope])
  // The keyboard replaces the root. Carry its modulation to every part
  // and keep the original route ID for strips and automation.
  for (const link of incoming(p, pad, 'note')) {
    link.key = 'pitch'
    link.to = p.parts[0].amp.id
    for (const b of p.parts.slice(1)) p.links.push({ ...link, id: uid(p), to: b.amp.id })
  }
  p.local = {}
  p.main.mode = 0
  // only a group that cuts its own members has a keyboard equivalent.
  p.main.restrike = d.restrike
  if (d.choke) p.main.restrike = choke.mode(d).id === 'both' ? d.cutTime : 0
  p.main.cutAt = d.cutAt
  let limited = false
  for (const b of p.parts) {
    b.pad = ''
    b.keyLow = defs.part.keyLow.min
    b.keyHigh = defs.part.keyHigh.max
    b.keyFade = defs.part.keyFade.initial
    b.keyRole = keyRoles.all
    // A kit can mute a pad in the mix. Its underlying parts are still
    // available to play at their own power settings in the new voice.
    for (const k of ['level', 'pan']) {
      const def = defs.amp[k],
        v = b.amp[k] + d[k]
      b.amp[k] = clamp(v, def.min, def.max)
      limited ||= b.amp[k] !== v
    }
    for (const m of b.sources) {
      // An unpitched recording can now follow the keyboard. Put its
      // original sounding pitch at the root. Keep explicit Track routes.
      const root = d.note + p.main.tune
      if (
        m.kind === 'take' &&
        m.track === 0 &&
        !incoming(p, m.id, 'track').length &&
        root >= 12 &&
        root <= 108
      ) {
        m.track = 100
        m.root = root
      }
    }
  }
  if (p.views) {
    p.views = p.views.filter((v) => v.pad === d.id)
    for (const view of p.views) moveTouch(view, d, true)
  }
  retargetMix(p, d.id, p.main.id)
  audition(p, d.note)
  clean(p)
  const roots = new Set(p.mods.map((m) => m.id))
  const used = new Set(
    [...p.links.filter((l) => !roots.has(l.to)), ...parked].flatMap((l) => [l.from, l.via])
  )
  for (const part of p.parts) if (part.rule) used.add(part.rule)
  for (const view of p.views || []) {
    for (const path of view.fields) {
      const id = path.split('.')[0]
      const link = p.links.find((l) => l.id === id)
      used.add(link ? link.to : id)
    }
  }
  const needed = upstream(p, used)
  p.mods = p.mods.filter((m) => needed.has(m.id))
  clean(p)
  return { patch: validate(p), limited }
}

function asDrum(source, key) {
  if (source.device !== 'Voice' || !Number.isInteger(key) || key < 12 || key > 108)
    throw Error('Choose a playable key first')
  const p = copy(source)
  p.device = 'Drum'
  const d = addPad(p, p.name, key, 'Hit', 'Alt')
  retargetMix(p, p.main.id, d.id)
  d.altMax = 0
  d.restrike = p.main.mode ? 0 : p.main.restrike
  d.cutAt = p.main.cutAt
  for (const b of p.parts) {
    b.pad = d.id
    const weight = b.keyRole === keyRoles.inner ? 0 : math.zone(b, key, null)
    b.keyRole = keyRoles.all
    if (!weight) b.on = 0
    else if (weight < 1)
      b.amp.level = Math.max(defs.amp.level.min, b.amp.level + 20 * Math.log10(weight))
  }
  if (!p.parts.some((b) => b.on)) throw Error('Play a note inside one of the key ranges first')
  for (const view of p.views || []) moveTouch(view, d, false)
  p.name = (p.name + ' · Pad').slice(0, limits.name)
  audition(p, key, d.id)
  return validate(p)
}

export const translate = { asVoice, asDrum }
