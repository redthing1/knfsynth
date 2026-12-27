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

// the editor uses two isolated memories. only the compiled module is passed to playback.
export function engine(base64) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  compiled = new WebAssembly.Module(bytes)
  math = plots(instance())
  documents = reader(instance())
}
