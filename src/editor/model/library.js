;(function (M) {
  'use strict'

  function installLibrary({ entries, defaults, recordings, defaultRecording }) {
    M.media.register(recordings)
    const library = new Map()

    for (const { key, file, device, title, category, options } of entries) {
      const sound = M.media.open(file)
      // factory and user files share the same document. each session edits a private copy.
      library.set(key, { ...options, key, title, category, device, open: () => M.copy(sound) })
    }

    if (!M.media.rows.has(defaultRecording)) throw Error('Missing default sample')
    Object.assign(M, { library, defaultRecording, defaultPresets: defaults })
  }

  M.installLibrary = installLibrary
})(KNF.Instruments)
