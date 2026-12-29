import { readFileSync } from 'fs'
import { write } from './output.js'

const [, , input, output, direct] = process.argv
const bytes = readFileSync(input)

if (direct === '1') {
  // Some compiler caches track included headers but miss embedded inputs.
  const hash = Bun.SHA256.hash(bytes, 'hex')
  write(output, `// ${hash}\n#embed "${input}"\n`)
} else {
  // Byte lists avoid source encoding and string literal limits on MSVC.
  const rows = []
  for (let i = 0; i < bytes.length; i += 64)
    rows.push(bytes.subarray(i, i + 64).join(','))
  write(output, rows.join(',\n') + '\n')
}
