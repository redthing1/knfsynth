// Package the native window separately from the browser's audio worklet.
// The host supplies the font, player and factory bank from their original bytes.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const web = path.resolve(__dirname, '..', 'web')
const read = (file) => fs.readFileSync(file, 'utf8')

function css(file) {
  const resolve = (href) => path.join(path.dirname(file), href)
  return read(file)
    .replace(/@import url\('([^']+)'\);/g, (_, href) => css(resolve(href)))
    .replace("url('type/inter-variable.ttf')", "url('data:font/ttf;base64,@knf-font@')")
}

function script(text) {
  if (/<\/script/i.test(text)) throw Error('Unexpected script boundary')
  return '<script>\n' + text + '\n</script>'
}

module.exports = function page(editor) {
  const policy = [
    "default-src 'none'",
    "script-src 'unsafe-inline' 'wasm-unsafe-eval'",
    "style-src 'unsafe-inline'",
    'font-src data:',
    'img-src data: blob:',
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ')
  const html = read(path.join(web, 'index.html'))
    .replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${policy}">`)
    .replace(
      /<link rel="stylesheet" href="([^"]+)" \/>/g,
      (_, href) => '<style>\n' + css(path.join(web, href)) + '\n</style>'
    )
    .replace('<script src="generated/editor.js"></script>', () => script(editor))
    .replace('<script src="generated/engine.js"></script>', () => script('@knf-engine@'))
    .replace('<script src="generated/library.js"></script>', () => script('@knf-library@'))
  if (/<(?:script|link) [^>]*(?:src|href)=/i.test(html)) throw Error('Unpackaged editor asset')
  if (html.match(/@knf-\w+@/g)?.join(' ') !== '@knf-font@ @knf-engine@ @knf-library@')
    throw Error('Unexpected native editor assets')
  return html
}
