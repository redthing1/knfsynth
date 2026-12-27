'use strict'
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { runInNewContext } = require('node:vm')
const wasm = require('../../src/host/wasm/module.js')
const { runtime } = require('../../src/host/wasm/runtime.js')
const { encodeTo } = require('../../src/host/wasm/messages.js')
const { nodeIds } = require('../../src/knf/patch/catalog.js')
const factory = require('../../src/editor/model/library.js')

const web = resolve(__dirname, '../../web/generated')
runInNewContext(readFileSync(resolve(web, 'engine.js'), 'utf8'), { KNF: { engine: wasm.engine } })
factory.installLibrary(require('../../tools/library.cjs').pack())

function engine(rate, announce) {
  const player = runtime(wasm.wasmModule(), rate, nodeIds, announce)
  return { ...player, message: encodeTo(player.message) }
}

const { math, documents, wasmModule } = wasm
const { library, defaultPresets, defaultRecording } = factory
module.exports = {
  engine,
  library,
  defaultPresets,
  defaultRecording,
  math,
  documents,
  wasmModule,
  renderNote: require('./support/render.cjs')
}
