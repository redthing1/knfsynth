import { waveRate, waveFile } from './wave.js'
import { limits } from '../knf/patch/catalog.js'

const patchTypes = ['.json', '.knf']
const choosePatches = (multiple) => choose(patchTypes.join(','), multiple)
const isPatch = (file) => patchTypes.some((type) => file.name.toLowerCase().endsWith(type))

function droppedFile(data) {
  if (data?.files?.length) return data.files[0]
  for (const item of data?.items ?? []) {
    if (item.kind === 'file') return item.getAsFile()
  }
}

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
  // Native drops arrive as bounded UTF-8 text. A browser or picker supplies a File.
  if (typeof file !== 'string') {
    const limit = limits.fileBytes
    if (file.size > limit) throw Error(`Patch exceeds ${limit / 1e6} MB`)
    file = await file.text()
  }
  const data = JSON.parse(file)
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Invalid KNF patch')
  return data
}

async function open(dropped) {
  const file = dropped ?? (await choosePatches())[0]
  return file == null ? null : readPatch(file)
}

async function patches() {
  const files = await choosePatches(true)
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
    isPatch,
    droppedFile,
    patches,
    recording,
    async wavetable(dropped) {
      const file = await audioFile(dropped, '.wav,audio/wav')
      return file && waveFile(file.bytes, file.title)
    },
    save(data, title) {
      const encoder = new TextEncoder()
      // indent small patches. in long tables the indentation alone can
      // exceed the size of all the numbers in the document.
      const compact = JSON.stringify(data)
      if (encoder.encode(compact).length > limits.fileBytes) throw Error('Patch too large')
      let text = compact
      if (compact.length < 128 * 1024) {
        const readable = JSON.stringify(data, null, 2)
        if (encoder.encode(readable).length <= limits.fileBytes) text = readable
      }
      return write(name(title) + '.knf.json', text, 'application/json')
    },
    saveMidi(bytes, title) {
      return write(name(title) + '.mid', bytes, 'audio/midi')
    }
  }
}

async function audioFile(dropped, accept) {
  const file = dropped ?? (await choose(accept))[0]
  if (!file) return null
  if (file.size > 16_000_000) throw Error('Choose audio under 16 MB')

  return { bytes: await file.arrayBuffer(), title: file.name.replace(/\.[^.]+$/, '') }
}

async function recording(dropped) {
  const file = await audioFile(dropped, 'audio/*,.wav,.aif,.aiff,.flac')
  if (!file) return null
  const { bytes, title } = file
  const rate = waveRate(bytes) ?? 48000
  let decoder
  try {
    decoder = new OfflineAudioContext(1, 1, rate)
  } catch (error) {
    if (error.name !== 'NotSupportedError' || rate === 48000) throw error
    decoder = new OfflineAudioContext(1, 1, 48000)
  }
  const data = await decoder.decodeAudioData(bytes)
  return { data, title }
}

export { fileAccess }
