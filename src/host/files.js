import { limits } from '../knf/patch/catalog.js'

const patchTypes = '.json,.knf'

async function choose(accept, multiple = false) {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = accept
  input.multiple = multiple

  // keep a live input while WebKit waits on the native file panel.
  input.hidden = true
  document.body.append(input)
  try {
    return await new Promise((resolve) => {
      input.oncancel = () => resolve([])
      input.onchange = () => resolve(Array.from(input.files || []))
      input.click()
    })
  } finally {
    input.remove()
  }
}

async function readPatch(file) {
  const limit = limits.fileBytes
  if (file.size > limit) throw Error(`Patch exceeds ${limit / 1e6} MB`)
  return JSON.parse(await file.text())
}

async function open() {
  const [file] = await choose(patchTypes)
  return file ? readPatch(file) : null
}

async function patches() {
  const files = await choose(patchTypes, true)
  return files.map((file) => ({ name: file.name, read: () => readPatch(file) }))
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
    patches,
    recording,
    save(data, title) {
      const encoder = new TextEncoder()
      let text = JSON.stringify(data, null, 2)
      if (encoder.encode(text).length > limits.fileBytes) {
        text = JSON.stringify(data)
        if (encoder.encode(text).length > limits.fileBytes)
          throw Error('Patch too large · use shorter takes')
      }
      return write(name(title) + '.knf.json', text, 'application/json')
    },
    saveMidi(bytes, title) {
      return write(name(title) + '.mid', bytes, 'audio/midi')
    }
  }
}

// a resampled single-cycle wav can have an extra partial sample at the
// seam. request the source rate and leave the actual decoding to the host.
function waveRate(bytes) {
  const view = new DataView(bytes)
  const tag = (i) => String.fromCharCode(...new Uint8Array(bytes, i, 4))
  if (bytes.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return

  for (let i = 12; i + 8 <= bytes.byteLength; ) {
    const n = view.getUint32(i + 4, true)
    if (i + 8 + n > bytes.byteLength) return
    if (tag(i) === 'fmt ' && n >= 16) {
      const rate = view.getUint32(i + 12, true)
      if (rate >= limits.minRate && rate <= limits.maxRate) return rate
      return
    }
    i += 8 + n + (n % 2)
  }
}

async function recording(dropped) {
  const file = dropped ?? (await choose('audio/*,.wav,.aif,.aiff,.flac'))[0]
  if (!file) return null
  if (file.size > 16_000_000) throw Error('Choose audio under 16 MB')

  const bytes = await file.arrayBuffer()
  const rate = waveRate(bytes) ?? 48000
  let decoder
  try {
    decoder = new OfflineAudioContext(1, 1, rate)
  } catch (error) {
    if (error.name !== 'NotSupportedError' || rate === 48000) throw error
    decoder = new OfflineAudioContext(1, 1, 48000)
  }
  const data = await decoder.decodeAudioData(bytes)
  return { data, title: file.name.replace(/\.[^.]+$/, '') }
}

export { fileAccess }
