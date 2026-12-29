import { readFileSync } from 'fs'
import { dirname, join } from 'path'
import { finish } from './finish.js'

const editor = join(import.meta.dir, '../src/editor')
const read = (file) => readFileSync(file, 'utf8')
const policy = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'unsafe-inline'",
  'font-src data:',
  'img-src data: blob:',
  "base-uri 'none'",
  "form-action 'none'"
].join('; ')

function css(file) {
  return read(file)
    .replace(/@import url\('([^']+)'\);/g, (_, href) => css(join(dirname(file), href)))
    .replace(/url\('finish:(\w+)'\)/g, (_, name) => finish(name))
    .replace("url('type/inter-variable.ttf')", () => {
      const bytes = readFileSync(join(editor, 'fabric/type/inter-variable.ttf'))
      return "url('data:font/ttf;base64," + bytes.toString('base64') + "')"
    })
}

// desktop supplies the player and bank as separate resources. a browser
// page carries both so it can be opened directly from a local file.
export function page(script, assets) {
  const native = !assets
  let html = read(join(editor, 'index.html'))
    .replace(
      /<link rel="stylesheet" href="([^"]+)" \/>/g,
      (_, href) => '<style>\n' + css(join(editor, href)) + '\n</style>'
    )
    .replace(/@knf-(\w+)@/g, (slot, key) => {
      if (native && key !== 'editor') return slot
      const code = key === 'editor' ? script : read(join(assets, key + '.js'))
      if (/<\/script/i.test(code)) throw Error('Unexpected script boundary')
      return '\n' + code + '\n'
    })
  if (native) {
    html = html.replace(
      '<head>',
      `<head><meta http-equiv="Content-Security-Policy" content="${policy}">`
    )
  }
  if (/<(?:script|link) [^>]*(?:src|href)=/i.test(html)) throw Error('Unpackaged editor asset')
  const slots = html.match(/@knf-\w+@/g) ?? []
  if (slots.join(' ') !== (native ? '@knf-engine@ @knf-library@' : ''))
    throw Error('Unexpected editor layout')
  return html
}
