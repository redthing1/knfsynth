'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const vm = require('node:vm')
const { native } = require('../tools/bundle.cjs')
const { execFileSync } = require('node:child_process')
const { readFileSync } = require('node:fs')
const page = require('../tools/editor.cjs')
const read = (file) => readFileSync(path.join(__dirname, '..', file))

function checkImports(modules) {
  const checked = new Set()
  const chain = new Set()
  function visit(name) {
    if (checked.has(name)) return
    assert(!chain.has(name), 'Circular editor import through ' + name)
    chain.add(name)
    for (const dep of modules[name].imports) {
      if (name.startsWith('src/editor/fabric/'))
        assert(dep.path.startsWith('src/editor/fabric/'), name + ' requires ' + dep.path)
      visit(dep.path)
    }
    chain.delete(name)
    checked.add(name)
  }
  for (const name of Object.keys(modules)) {
    assert(!name.startsWith('src/host/web/'), name + ' included in the native window')
    visit(name)
  }
}

async function check() {
  const { script, modules } = await native(require(path.resolve(process.argv[2])))
  checkImports(modules)
  const html = execFileSync(process.argv[3], ['--print'], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024
  })
  const expected = page(script)
    .replace('@knf-font@', () =>
      read('src/editor/fabric/type/inter-variable.ttf').toString('base64')
    )
    .replace('@knf-engine@', () => read('web/generated/engine.js').toString())
    .replace('@knf-library@', () => read('web/generated/library.js').toString())
  assert(html === expected, 'Embedded page differs from the packaged editor')

  // a missing font should still leave a functioning editor after fallback.
  const packets = []
  class Element {
    addEventListener() {}
    setAttribute() {}
    append() {}
    prepend() {}
  }
  const frame = vm.createContext({
    atob,
    TextEncoder,
    TextDecoder,
    structuredClone,
    setInterval() {},
    HTMLElement: Element,
    customElements: { define() {} },
    IntersectionObserver: class {},
    ResizeObserver: class {
      observe() {}
    },
    document: {
      fonts: [
        {
          async load() {
            await Promise.resolve()
            packets.push('font fallback')
            throw Error('Font unavailable')
          }
        }
      ],
      querySelector: () => new Element(),
      createElement: () => new Element(),
      addEventListener() {}
    },
    window: {
      addEventListener() {},
      webkit: { messageHandlers: { knf: { postMessage: (data) => packets.push(data) } } }
    }
  })
  for (const [, text] of html.matchAll(/<script>([\s\S]*?)<\/script>/g))
    await vm.runInContext(text, frame)
  assert.deepEqual(packets, ['font fallback', 'preferences', 'ready'])
  assert.equal(typeof frame.KNF.receive, 'function')
}

check()
