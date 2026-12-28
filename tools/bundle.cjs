'use strict'
const output = require('./output.cjs')
const page = require('./editor.cjs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')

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
  const { script: compiler } = await bundle(esbuild, {
    stdin: {
      sourcefile: 'compiler.js',
      resolveDir: root,
      contents: "import { install } from './src/host/wasm/pack.js'\ninstall(globalThis)"
    }
  })
  return bundle(esbuild, {
    globalName: 'KNF',
    stdin: {
      sourcefile: 'browser.js',
      resolveDir: root,
      contents: `export { engine } from './src/host/wasm/module.js'
        import { start as open } from './src/host/web/start.js'
        export function start(bank) { open(bank, ${JSON.stringify(processor)}, ${JSON.stringify(compiler)}) }`
    }
  })
}

async function native(esbuild) {
  return bundle(esbuild, { globalName: 'KNF', entryPoints: ['src/host/editor/start.js'] })
}

module.exports = { native, browser }

async function main() {
  const esbuild = require(path.resolve(process.argv[2]))
  const web = await browser(esbuild)
  const window = await native(esbuild)
  output('web/generated/editor.js', web.script)
  output('generated/editor.html.in', page(window.script))
}

if (require.main === module) main()
