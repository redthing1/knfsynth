import { plots } from './plots.js'
import { reader } from './documents.js'

export let math, documents
let compiled

export function wasmModule() {
  return compiled
}

export function instance() {
  const api = new WebAssembly.Instance(compiled).exports
  api._initialize()
  return api
}

function decode(base64) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(base64)

  const data = atob(base64)
  const bytes = new Uint8Array(data.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = data.charCodeAt(i)
  return bytes
}

// the editor uses two isolated memories. only the compiled module is passed to playback.
export function engine(base64) {
  compiled = new WebAssembly.Module(decode(base64))
  math = plots(instance())
  documents = reader(instance())
}
