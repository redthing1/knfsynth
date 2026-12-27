;(function (M) {
  'use strict'
  let compiled
  function wasmModule() {
    if (!compiled) {
      const bytes = Uint8Array.from(atob(M.wasmBytes), (c) => c.charCodeAt(0))
      compiled = new WebAssembly.Module(bytes)
      delete M.wasmBytes
    }
    return compiled
  }

  M.wasmModule = wasmModule
})(KNF.Instruments)
