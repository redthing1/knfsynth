import { effectsFor, labels, modEffects, stereoEffects } from '../../knf/patch/catalog.js'
import { chain, insert } from './chain.js'
import { build } from './create.js'
import { groups } from './groups.js'
import { copyInsert, pasteInsert } from './transfer.js'

// A starting sound is an ordinary copied chain. It uses the same slot
// budget, audition and editing path as one borrowed from another patch.
function spring() {
  const p = build('Spring')
  const delay = insert(p, null, 'echo', {
    name: p.name,
    time: 27,
    feedback: 91,
    tone: 3640,
    spread: 21,
    width: 4,
    tapAfter: 1,
    mix: 22
  })
  insert(p, delay, 'phaser', {
    name: 'Chirp',
    cut: 2810,
    spread: 0.28,
    q: 56,
    notches: 96,
    mix: 100
  })
  insert(p, delay, 'diffuser', { time: 6, density: 57, balance: -41, mix: 100 })
  return copyInsert(p, delay)
}

function plate() {
  const p = build('Plate')
  const room = insert(p, null, 'room', {
    name: p.name,
    time: 0,
    size: 12,
    bloom: 15,
    decay: 2450,
    motion: 18,
    balance: 100,
    cut: 167,
    damp: 30,
    dampFreq: 6480,
    bassTime: 0.76,
    width: 100,
    mix: 30
  })
  return copyInsert(p, room)
}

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

function flange() {
  const p = build('Flange')
  const pair = insert(p, null, 'parallel', { name: p.name, mix: 82 })
  const [reference, sweep] = pair.lanes
  reference.name = 'Head 1'
  sweep.name = 'Head 2'
  sweep.invert = 1
  const voice = { type: 0, rate: 0.16, spread: 0, cut: 20, mix: 100 }
  // The moving head passes the fixed one twice each turn.
  insert(p, reference, 'chorus', { ...voice, name: 'Fixed', time: 2.5, depth: 0 })
  insert(p, sweep, 'chorus', { ...voice, name: 'Sweep', time: 0.5, depth: 2 })
  return copyInsert(p, pair)
}

const recipes = { echo: [spring], room: [plate, shimmer], chorus: [flange] }

function sharedOptions(kinds, slots) {
  if (slots <= 0) return []
  const options = []
  for (const kind of kinds) {
    options.push(kind)
    for (const make of recipes[kind] || []) {
      const sound = make()
      if (chain.accepts(null, slots, chain.requirements(sound.processor))) options.push(sound)
    }
  }
  return options
}

export function insertOptions(part, slots, source) {
  if (slots <= 0) return []
  if (source) return [...modEffects]
  if (part) return [...effectsFor(part)]
  return sharedOptions(effectsFor(part), slots)
}

export function sendOptions(p) {
  return sharedOptions(stereoEffects, groups.returnSlots(p))
}

export const effectName = (option) => option.processor?.name || labels[option]

// Keep the first reflection close. Let the mids spread out after the
// attack and clear the bass sooner. Saved rooms retain their own voicing.
export const roomStart = {
  time: 5,
  size: 53,
  distance: 34,
  balance: 18,
  bloom: 63,
  decay: 1860,
  bassTime: 0.42,
  bassFreq: 300,
  damp: 30,
  dampFreq: 4800,
  motion: 18,
  width: 100
}

export function addEffect(p, target, option, index, settings) {
  if (option === 'room') settings = { ...roomStart, ...settings }
  return option.processor
    ? pasteInsert(p, option, target, index)
    : insert(p, target, option, settings, index)
}

export function addWetReturn(p, option, name = effectName(option) + ' return') {
  const lane = groups.addReturn(p, name)
  addEffect(p, lane, option).mix = 100
  return lane
}
