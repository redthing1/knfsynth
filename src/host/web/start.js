import { start as open } from '../../editor/workspace/app.js'
import { stop } from '../../editor/panels/play.js'
import { installLibrary } from '../../editor/model/library.js'
import { fileAccess } from '../files.js'
import { midiInput } from './midi.js'
import { host } from './audio.js'
import { browserPreferences } from './preferences.js'

export function start(bank, processor, compiler) {
  installLibrary(bank)
  const locationState = {
    replace(key, layout, side) {
      const suffix = side === undefined ? '' : side ? '/b' : '/a'
      const url = '#' + key + '/' + layout.toLowerCase() + suffix
      if (location.hash === url) return
      try {
        history.replaceState(null, '', url)
      } catch {}
    },
    subscribe(open) {
      const read = () => {
        const [key, layout, side] = location.hash.slice(1).toLowerCase().split('/')
        open(key, layout, side === 'a' ? 0 : side === 'b' ? 1 : undefined)
      }
      window.addEventListener('hashchange', read)
      read()
    }
  }

  open({
    audio: (callbacks) => host(callbacks, processor, window, compiler),
    files: fileAccess(),
    preferences: browserPreferences(window),
    midi: navigator.requestMIDIAccess ? midiInput : null,
    navigation: locationState
  })
  window.addEventListener('pagehide', stop)
  document.body.dataset.ready = 'yes'
}
