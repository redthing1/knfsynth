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

async function recording(dropped) {
  const file = dropped ?? (await choose('audio/*,.wav,.aif,.aiff,.flac'))[0]
  if (!file) return null
  if (file.size > 16_000_000) throw Error('Choose an attack under 16 MB')

  const decoder = new OfflineAudioContext(1, 1, 48000)
  const data = await decoder.decodeAudioData(await file.arrayBuffer())
  return { data, title: file.name.replace(/\.[^.]+$/, '') }
}

export { fileAccess }
