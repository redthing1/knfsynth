import { page } from './page.js'
import { write } from './output.js'
import { webPages } from './site.js'

async function bundle(source) {
  const { outputs, metafile } = await Bun.build({
    root: import.meta.dir + '/..',
    files: { 'entry.js': source },
    entrypoints: ['entry.js'],
    format: 'iife',
    target: 'browser',
    metafile: true
  })
  if (outputs.length !== 1) throw Error('Expected a self-contained script')
  return { script: await outputs[0].text(), modules: metafile.inputs }
}

async function browser() {
  const [audio, compiler] = await Promise.all([
    bundle("import { register } from './src/host/web/worklet.js'; register(globalThis)"),
    bundle("import { install } from './src/host/wasm/pack.js'; install(globalThis)")
  ])

  return bundle(`import { engine } from './src/host/wasm/module.js'
    import { start } from './src/host/web/start.js'
    globalThis.KNF = {
      engine,
      start(bank) { start(bank, ${JSON.stringify(audio.script)}, ${JSON.stringify(compiler.script)}) }
    }`)
}

export function native() {
  return bundle("import * as host from './src/host/editor/start.js'; globalThis.KNF = host")
}

if (import.meta.main) {
  const [, , output, assets] = process.argv
  const { script } = await (assets ? browser() : native())
  const html = page(script, assets)
  if (assets) webPages(html, output, assets)
  else write(output, html)
}
