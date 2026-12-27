// ship a file://-safe module without a fetch, local server or JS polyfills.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const input = process.argv[2]
if (!input) throw Error('Pass the compiled knf_web.wasm file')
const bytes = fs.readFileSync(input)
const moduleInfo = new WebAssembly.Module(bytes)
const imports = WebAssembly.Module.imports(moduleInfo)
if (imports.length)
  throw Error('Audio worklet cannot import ' + imports.map((i) => i.name).join(', '))

const target = path.join(__dirname, '../web/generated/engine.js')
const header = '// generated from the KNF C++ player by tools/wasm.cjs\n'
const body = header + 'KNF.Instruments.wasmBytes="' + bytes.toString('base64') + '"\n'
if (process.argv.includes('--check')) {
  if (fs.readFileSync(target, 'utf8') !== body) throw Error('The WebAssembly build changed')
} else {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, body)
}
