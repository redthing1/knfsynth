// ship a file://-safe module without a fetch, local server or JS polyfills.
'use strict'
const fs = require('node:fs')
const output = require('./output.cjs')
const input = process.argv[2]
if (!input) throw Error('Pass the compiled knf_web.wasm file')
const bytes = fs.readFileSync(input)
const moduleInfo = new WebAssembly.Module(bytes)
const imports = WebAssembly.Module.imports(moduleInfo)
if (imports.length)
  throw Error('Audio worklet cannot import ' + imports.map((i) => i.name).join(', '))

const header = '// generated from the KNF C++ player by tools/wasm.cjs\n'
const body = header + 'KNF.engine("' + bytes.toString('base64') + '")\n'
output('web/generated/engine.js', body)
