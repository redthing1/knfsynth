import { media } from './material.js'
import { copy } from './patch.js'

export const library = new Map()
export let defaultPresets, defaultRecording

function installLibrary({ entries, defaults, recordings, defaultRecording: sample }) {
  media.register(recordings)
  library.clear()

  for (const { key, file, device, title, category, options } of entries) {
    const sound = media.open(file)
    // factory and user files share the same document. each session edits a private copy.
    library.set(key, { ...options, key, title, category, device, open: () => copy(sound) })
  }

  if (!media.rows.has(sample)) throw Error('Missing default sample')
  defaultPresets = defaults
  defaultRecording = sample
}

export { installLibrary }
