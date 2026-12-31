import { audioLinks, defs, grainRead, labels } from '../../knf/patch/catalog.js'
import { chain } from './chain.js'
import { media } from './material.js'
import { repeat } from './repeat.js'
import { meterOf, signature } from './meter.js'
import { sourceTree, audioGraph } from './oscillators.js'
import { copy, chainNodes } from './patch.js'

export const library = new Map()
export let defaultPresets

// Search by a familiar effect or an active mode, even after renaming the module.
const aliases = {
  room: 'reverb',
  parallel: 'split',
  lift: 'ott multiband',
  convolve: 'convolution'
}

function searchTerms(m) {
  const terms = [aliases[m.kind]]
  const controls = defs[m.kind]
  for (const key of ['type', 'clock', 'mode', 'color', 'operation']) {
    const spec = controls?.[key]
    const option = spec?.options?.[m[key] ?? spec.initial]
    if (option) terms.push(option.name ?? option)
  }
  if (m.kind === 'take' && m.clock === grainRead) terms.push('granular')
  return terms.join(' ').trim()
}

export function initialSound(device) {
  for (const entry of library.values()) {
    if (entry.device === device && entry.init) return entry
  }
  throw Error('Missing init sound for ' + device)
}

// only the selected result needs an editable document. searching never
// copies audio, constructs a Session or asks the player for a preview.
function ingredients(p) {
  const words = new Set()
  words.add(p.name)
  if (p.seq.events.length) {
    for (const bar of meterOf(p.seq)) {
      words.add(signature(bar))
      words.add(bar.groups.join('+'))
    }
  }
  for (const pad of p.pads) {
    words.add(pad.name)
    words.add(pad.main)
    words.add(pad.alt)
  }
  const inserts = []
  const sources = []
  function module(m) {
    words.add(m.name)
    words.add(labels[m.kind] ?? m.kind)
    const terms = searchTerms(m)
    if (terms) words.add(terms)
    return terms
  }

  function effects(fx, owner, part, source) {
    for (const m of chainNodes(fx)) {
      const terms = module(m)
      if (m.driver) words.add('Filter FM')
      if (!chain.movable(m)) continue
      const { id, name, kind } = m
      const path = source ? [source.name + ' · Mod'] : []
      if (!fx.includes(m)) for (const step of chain.path(p, m)) path.push(step.lane.name)
      const { drivers } = chain.driverInputs(part, m)
      inserts.push({ id, name, kind, owner, path, terms, ...chain.requirements(m, drivers) })
    }
  }
  for (const part of p.parts) {
    words.add(part.name)

    const pad = p.pads.find((d) => d.id === part.pad)
    const owner = { part: part.name, pad: pad?.name, main: pad?.main, alt: pad?.alt }
    const graph = audioGraph(part)
    for (const { wire } of graph.edges) {
      const mode = audioLinks[wire.link]
      words.add(mode.name)
      words.add(mode.short)
    }
    for (const { source, depth, size, insertCount } of sourceTree(part)) {
      const terms = module(source)
      const { id, name, kind } = source
      const outputs = graph.edges
        .filter(({ from }) => from === source)
        .map(({ wire, to }) => ({ link: wire.link, to: to.name }))
      sources.push({ id, name, kind, owner, outputs, size, insertCount, depth, terms })
      if (source.modFx?.length) effects(source.modFx, owner, part, source)
    }
    effects(part.fx, owner, part)
  }
  const repeats = []
  for (const m of p.mods) {
    module(m)
    if (m.kind !== 'repeat') continue
    const { id, name, length } = m
    const targets = repeat.parts(p, m).map((b) => b.name)
    repeats.push({ id, name, length, targets })
  }
  effects(p.bus, {})
  return { keywords: [...words].join(' ').toLowerCase(), name: p.name, sources, inserts, repeats }
}

export function describe({ patch, other }) {
  const sides = [patch, other].filter(Boolean).map(ingredients)
  return { keywords: sides.map((s) => s.keywords), ingredients: sides }
}

function addFile(filename, file) {
  // compare the actual document. a name can describe several revisions,
  // and the same file can arrive under a new name.
  const source = JSON.stringify(file)
  for (const entry of library.values()) {
    if (entry.sameFile?.(source)) return { entry, added: false }
  }

  const info = media.inspect(file)
  const { name, device } = info.second ? info.other : info.patch
  const key = 'personal-' + library.size
  let sound
  const entry = {
    key,
    filename,
    title: name,
    device,
    bank: 'Personal',
    category: device,
    detail: 'Personal',
    pad: info.view?.pad,
    ...describe(info),
    sameFile: (candidate) => candidate === source,
    open() {
      sound ??= media.open(JSON.parse(source))
      return copy(sound)
    }
  }
  library.set(key, entry)
  return { entry, added: true }
}

export async function addFiles(files, signal) {
  const entries = []
  const errors = []
  let added = 0

  // one transient document at a time, even when picking a folder's worth of takes.
  for (const file of files) {
    if (signal?.aborted) break
    try {
      const data = await file.read()
      if (signal?.aborted) break
      const result = addFile(file.name, data)
      entries.push(result.entry)
      if (result.added) added++
    } catch (error) {
      errors.push(file.name + ' · ' + error.message)
    }
  }
  return { entries, errors, added }
}

function installLibrary({ entries, defaults, recordings, defaultRecording: sample }) {
  media.register(recordings)
  library.clear()

  for (const { key, file, device, title, category, options } of entries) {
    // index the packaged documents in place. only open a sound early
    // when it contributes recordings to the shared sample picker.
    let sound = file.recordings ? media.open(file) : null
    library.set(key, {
      bank: 'Factory',
      pad: file.view?.pad,
      ...options,
      key,
      title,
      category,
      device,
      favorite: key,
      ...describe(sound ?? media.sides(file)),
      open() {
        sound ??= media.open(file)
        return copy(sound)
      }
    })
  }

  // the default can be embedded in one of the patches.
  media.selectDefault(sample)
  defaultPresets = defaults
}

export { installLibrary }
