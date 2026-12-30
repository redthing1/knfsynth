'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const vm = require('node:vm')
const { native } = require('../tools/bundle.js')
const { execFileSync } = require('node:child_process')
const { readFileSync } = require('node:fs')
const { page } = require('../tools/page.js')
const read = (file) => readFileSync(path.join(process.env.KNF_GENERATED, file))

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
  const { script, modules } = await native()
  checkImports(modules)
  const html = execFileSync(process.argv[2], ['--print'], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024
  })
  const expected = page(script)
    .replace('@knf-engine@', () => read('engine.js').toString())
    .replace('@knf-library@', () => read('library.js').toString())
  assert(html === expected, 'Embedded page differs from the packaged editor')

  await start(html, false)
  await start(html, true)
}

async function start(html, windows) {
  // a missing font should still leave a functioning editor after fallback.
  const packets = []
  const bridge = { postMessage: (data) => packets.push(data) }
  if (windows) bridge.addEventListener = (name, fn) => (bridge[name] = fn)
  class Element {
    addEventListener() {}
    setAttribute() {}
    append() {}
    prepend() {}
  }
  const notice = new Element()
  const handlers = {}
  const frame = vm.createContext({
    atob,
    TextEncoder,
    TextDecoder,
    structuredClone,
    setInterval() {},
    setTimeout() {},
    clearTimeout() {},
    HTMLElement: Element,
    getComputedStyle: () => ({ display: 'flex' }),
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
      querySelector: (selector) => (selector === '#notice' ? notice : new Element()),
      createElement: () => new Element(),
      addEventListener() {}
    },
    window: {
      addEventListener(name, fn) {
        handlers[name] = fn
      },
      ...(windows ? { chrome: { webview: bridge } } : { webkit: { messageHandlers: { knf: bridge } } })
    }
  })
  for (const [, text] of html.matchAll(/<script>([\s\S]*?)<\/script>/g))
    await vm.runInContext(text, frame)
  assert.deepEqual(packets, ['font fallback', 'preferences', 'ready'])
  assert.equal(typeof frame.KNF.receive, 'function')
  if (windows) bridge.message({ data: { preferences: {} } })

  // The packaged editor must claim file drops even without the browser shell.
  const file = { name: 'Patch.knf.json', size: 1, text: async () => '{' }
  const dataTransfer = { types: ['Files'], files: [file] }
  const event = () => ({
    dataTransfer,
    preventDefault() {
      this.defaultPrevented = true
    }
  })
  const hover = event()
  handlers.dragover(hover)
  assert.ok(hover.defaultPrevented)
  assert.equal(dataTransfer.dropEffect, 'copy')
  const drop = event()
  await handlers.drop(drop)
  assert.ok(drop.defaultPrevented)
  assert.match(notice.textContent, /Could not open/)
  notice.textContent = ''
  file.name = 'Sample.wav'
  await handlers.drop({ ...event(), defaultPrevented: true })
  assert.equal(notice.textContent, '')

  dataTransfer.files = []
  dataTransfer.types = ['text/uri-list']
  const unreadable = event()
  await handlers.drop(unreadable)
  assert.ok(unreadable.defaultPrevented)
  assert.match(notice.textContent, /Open patch/)

  // Some views expose a file only through DataTransferItem.
  file.name = 'Preset.KNF'
  dataTransfer.items = [{ kind: 'file', getAsFile: () => file }]
  await handlers.drop(event())
  assert.match(notice.textContent, /Could not open/)
  notice.textContent = ''
  await frame.KNF.receive({ patchDrop: 'null' })
  assert.match(notice.textContent, /Invalid KNF patch/)
}

check()
