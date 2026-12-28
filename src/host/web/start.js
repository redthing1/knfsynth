import { start as open } from '../../editor/workspace/app.js'
import { editor } from '../../editor/workspace/context.js'
import { openFile } from '../../editor/workspace/files.js'
import { say } from '../../editor/workspace/messages.js'
import { stop } from '../../editor/panels/play.js'
import { installLibrary } from '../../editor/model/library.js'
import { fileAccess } from '../files.js'
import { midiInput } from './midi.js'
import { host } from './audio.js'
import { browserPreferences } from './preferences.js'
import { autosave, editStore } from './edits.js'

export async function start(bank, processor, compiler) {
  installLibrary(bank)
  const store = await editStore(window).catch(() => null)
  const edits = autosave(editor, store, say)
  const locationState = {
    replace(key, layout, side) {
      const suffix = side === undefined ? '' : side ? '/b' : '/a'
      const url = '#' + key + '/' + layout.toLowerCase() + suffix
      const draft = edits.current()
      if (history.state?.draft === draft) {
        if (location.hash === url) return
        if (draft) edits.commit()
      }
      try {
        history.replaceState({ draft }, '', url)
      } catch {}
    },
    async subscribe(open) {
      const read = () => {
        const [key, layout, side] = location.hash.slice(1).toLowerCase().split('/')
        open(key, layout, side === 'a' ? 0 : side === 'b' ? 1 : undefined)
      }
      try {
        // Reload this tab's edit, but keep a shared preset link independent.
        const id = location.hash ? history.state?.draft : (await store?.list())?.[0]?.id
        if (id && store) await edits.restore(id)
      } catch {
        say('Could not reopen the last edit')
      }
      if (!editor.current) read()
      window.addEventListener('hashchange', read)
      document.body.dataset.ready = 'yes'
    }
  }

  open({
    audio: (callbacks) => {
      const audio = host(callbacks, processor, window, compiler)
      audio.commit = edits.commit
      return audio
    },
    recent: edits.recent,
    files: fileAccess(),
    preferences: browserPreferences(window),
    themeChanged(instrument) {
      const color = getComputedStyle(instrument).backgroundColor
      document.querySelector('meta[name="theme-color"]').content = color
      document.documentElement.style.backgroundColor = color
    },
    fullscreen() {
      if (!document.fullscreenEnabled) return
      const active = document.fullscreenElement
      return {
        name: active ? 'Exit full screen' : 'Full screen',
        action: () => {
          const change = active
            ? document.exitFullscreen()
            : document.documentElement.requestFullscreen()
          change.catch(() => say('Full screen unavailable'))
        }
      }
    },
    midi: navigator.requestMIDIAccess ? midiInput : null,
    navigation: locationState
  })
  window.addEventListener('pagehide', stop)
  window.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  })
  window.addEventListener('drop', (e) => {
    const file = e.dataTransfer.files[0]
    if (!file || e.defaultPrevented) return
    e.preventDefault()
    if (editor.host.files.isPatch(file)) openFile(file)
    else say('Drop a KNF patch')
  })
  if (document.querySelector('link[rel="manifest"]')) {
    try {
      await navigator.serviceWorker?.register('./offline.js')
    } catch {
      // Private windows and embedded pages can deny offline storage.
    }
  }
}
