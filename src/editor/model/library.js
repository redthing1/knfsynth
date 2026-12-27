import { labels } from '../../knf/patch/catalog.js'
import { media } from './material.js'
import { copy } from './patch.js'

export const library = new Map()
export let defaultPresets, defaultRecording

// only the selected result needs an editable document. searching never
// copies audio, constructs a Session or asks the player for a preview.
function ingredients(p) {
  const words = new Set()
  words.add(p.name)
  for (const pad of p.pads) {
    words.add(pad.name)
    words.add(pad.main)
    words.add(pad.alt)
  }
  function module(m) {
    words.add(m.name)
    words.add(labels[m.kind] ?? m.kind)
  }
  for (const part of p.parts) {
    words.add(part.name)
    part.sources.forEach(module)
    part.fx.forEach(module)
  }
  p.mods.forEach(module)
  p.bus.forEach(module)
  return [...words].join(' ').toLowerCase()
}

export function describe({ patch, other }) {
  return [patch, other].filter(Boolean).map(ingredients)
}

function installLibrary({ entries, defaults, recordings, defaultRecording: sample }) {
  media.register(recordings)
  library.clear()

  for (const { key, file, device, title, category, options } of entries) {
    const sound = media.open(file)
    // factory and user files share the same document. each session edits a private copy.
    library.set(key, {
      bank: 'Factory',
      ...options,
      key,
      title,
      category,
      device,
      favorite: key,
      keywords: describe(sound),
      open: () => copy(sound)
    })
  }

  if (!media.rows.has(sample)) throw Error('Missing default sample')
  defaultPresets = defaults
  defaultRecording = sample
}

export { installLibrary }
