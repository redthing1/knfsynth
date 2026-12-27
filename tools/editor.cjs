// build an offline document from the browser manifest. read the patches
// from the native factory bank so the binary carries each patch just once.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { pack } = require('./library.cjs')
const web = path.resolve(__dirname, '..', 'web')
const read = (file) => fs.readFileSync(file, 'utf8')
const marker = '__KNF_FACTORY_FILE__'

function library() {
  const { entries, ...rest } = pack()
  const meta = entries.map((entry) => ({ ...entry, file: marker }))
  const data = JSON.stringify({ ...rest, entries: meta }).replaceAll('<', '\\u003c')
  if (data.split(marker).length !== entries.length + 1) throw Error('Reserved library key')
  return 'KNF.Instruments.installLibrary(' + data + ')'
}

function css(file) {
  const resolve = (href) => path.join(path.dirname(file), href)
  return read(file)
    .replace(/@import url\('([^']+)'\);/g, (_, href) => css(resolve(href)))
    .replace(/url\('([^']+\.ttf)'\)/g, (_, href) => {
      const bytes = fs.readFileSync(resolve(href))
      return `url('data:font/ttf;base64,${bytes.toString('base64')}')`
    })
}

function script(src, tag = '') {
  const text = src === 'generated/library.js' ? library() : read(path.join(web, src))
  if (/<\/script/i.test(text)) throw Error('Unexpected script boundary in ' + src)
  return '<script' + tag + '>\n' + text + '\n</script>'
}

function fragments() {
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
    .replace(/<script data-browser [^>]+><\/script>/g, '')
    .replace(/<script (data-runtime )?src="([^"]+)"><\/script>/g, (_, tag, src) =>
      script(src, tag ? ' data-runtime' : '')
    )
    .replace(
      '</body>',
      () =>
        ['client', 'devices', 'start']
          .map((name) => script('../src/host/editor/' + name + '.js'))
          .join('\n') + '</body>'
    )
  if (/<(?:script|link) [^>]*(?:src|href)=/i.test(html)) throw Error('Unpackaged editor asset')
  return html.split(JSON.stringify(marker))
}

function source(parts) {
  const lines = [
    '#include "host/editor/view.hpp"',
    '#include "host/native/library.hpp"',
    'namespace knf::host::editor {',
    'std::string page() {',
    '  std::string html;',
    '  const auto bank = library();'
  ]
  for (const [index, fragment] of parts.entries()) {
    if (index) lines.push(`  html.append(bank[${index - 1}].file);`)
    // keep literals below compiler limits and preserve unicode at chunk boundaries.
    if (fragment.includes(')KNF"')) throw Error('Reserved string boundary')
    for (const [chunk] of fragment.matchAll(/[\s\S]{1,8192}/gu))
      lines.push('  html.append(R"KNF(' + chunk + ')KNF");')
  }
  lines.push('  return html;', '}', '} // namespace knf::host::editor', '')
  return lines.join('\n')
}

module.exports = { fragments }
if (require.main === module) fs.writeFileSync(process.argv[2], source(fragments()))
