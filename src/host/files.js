;(function (M) {
  'use strict'

  function choose(accept) {
    return new Promise((resolve) => {
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = accept
      input.oncancel = () => resolve(null)
      input.onchange = () => resolve(input.files?.[0] ?? null)
      input.click()
    })
  }

  const limit = M.limits.fileBytes

  async function open() {
    const file = await choose('.json,.knf')
    if (!file) return null
    if (file.size > limit) throw Error(`Patch exceeds ${limit / 1e6} MB`)
    return JSON.parse(await file.text())
  }

  function download(name, data, type) {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([data], { type }))
    link.download = name
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 3000)
  }

  const name = (title) => 'KNF ' + title.replace(/[^a-z0-9 -]/gi, '_').slice(0, 215)

  function fileAccess(write = download) {
    return {
      open,
      recording,
      save(data, title) {
        const text = JSON.stringify(data, null, 2)
        if (new TextEncoder().encode(text).length > limit)
          throw Error('Patch too large · use shorter takes')
        return write(name(title) + '.knf.json', text, 'application/json')
      },
      saveMidi(bytes, title) {
        return write(name(title) + '.mid', bytes, 'audio/midi')
      }
    }
  }

  async function recording(dropped) {
    const file = dropped ?? (await choose('audio/*,.wav,.aif,.aiff,.flac'))
    if (!file) return null
    if (file.size > 16_000_000) throw Error('Choose an attack under 16 MB')

    const decoder = new OfflineAudioContext(1, 1, 48000)
    const data = await decoder.decodeAudioData(await file.arrayBuffer())
    return { data, title: file.name.replace(/\.[^.]+$/, '') }
  }

  M.fileAccess = fileAccess
})(KNF.Instruments)
