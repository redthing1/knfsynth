import { readFileSync } from 'fs'
import { write } from './output.js'

const [, , input, output] = process.argv
const bytes = readFileSync(input)
const imports = WebAssembly.Module.imports(new WebAssembly.Module(bytes))
if (imports.length)
  throw Error('Audio worklet cannot import ' + imports.map((i) => i.name).join(', '))

// inline the player so opening a local file never needs a server.
write(output, 'KNF.engine("' + bytes.toString('base64') + '")\n')
