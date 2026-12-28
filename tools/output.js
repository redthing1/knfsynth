import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'fs'
import { dirname } from 'path'

// leave timestamps alone when the output is identical.
export function write(file, text) {
  if (existsSync(file) && readFileSync(file, 'utf8') === text) return
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}
