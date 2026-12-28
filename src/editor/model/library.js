import { labels } from '../../knf/patch/catalog.js'
import { media } from './material.js'
import { copy, chainNodes } from './patch.js'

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
    chainNodes(part.fx).forEach(module)
  }
  p.mods.forEach(module)
  chainNodes(p.bus).forEach(module)
  return [...words].join(' ').toLowerCase()
}

export function describe({ patch, other }) {
  return [patch, other].filter(Boolean).map(ingredients)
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
    keywords: describe(info),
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
