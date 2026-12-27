;(function (M) {
  'use strict'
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

  M.UI.start({
    audio: M.host,
    leave: M.UI.stop,
    files: M.fileAccess(),
    midi: navigator.requestMIDIAccess ? M.midiInput : null,
    navigation: locationState
  })
  document.body.dataset.ready = 'yes'
})(KNF.Instruments)
