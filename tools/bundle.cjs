'use strict'
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const target = path.join(root, 'web/generated/editor.js')

async function bundle(esbuild, input) {
  const result = await esbuild.build({
    absWorkingDir: root,
    bundle: true,
    write: false,
    metafile: true,
    target: 'es2022',
    charset: 'utf8',
    format: 'iife',
    ...input
  })
  return { script: result.outputFiles[0].text, modules: result.metafile.inputs }
}

async function browser(esbuild) {
  // local files have no server. carry the worklet as a self-contained script.
  const { script: processor } = await bundle(esbuild, {
    stdin: {
      sourcefile: 'processor.js',
      resolveDir: root,
      contents: "import { register } from './src/host/web/worklet.js'\nregister(globalThis)"
    }
  })
  return bundle(esbuild, {
    globalName: 'KNF',
    stdin: {
      sourcefile: 'browser.js',
      resolveDir: root,
      contents: `export { engine } from './src/host/wasm/module.js'
        import { start as open } from './src/host/web/start.js'
        export function start(bank) { open(bank, ${JSON.stringify(processor)}) }`
    }
  })
}

async function native(esbuild) {
  return bundle(esbuild, { globalName: 'KNF', entryPoints: ['src/host/editor/start.js'] })
}

module.exports = { native, browser }

async function main() {
  const esbuild = require(path.resolve(process.argv[2]))
  const { script: source } = await browser(esbuild)
  if (process.argv.includes('--check')) {
    if (fs.readFileSync(target, 'utf8') !== source)
      throw Error('Browser editor changed. Build the knf-browser target.')
  } else {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, source)
  }
}

if (require.main === module) main()
