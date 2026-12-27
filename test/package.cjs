'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const vm = require('node:vm')
const { native } = require('../tools/bundle.cjs')
const { fragments } = require('../tools/editor.cjs')
const { pack } = require('../tools/library.cjs')

async function check() {
  const script = await native(require(path.resolve(process.argv[2])))
  assert.doesNotMatch(script, /AudioWorkletProcessor|src\/host\/web\//)
  const parts = fragments(script)
  const { entries } = pack()
  assert.equal(parts.length, entries.length + 1)
  const html = parts.reduce(
    (out, part, i) => out + (i ? JSON.stringify(entries[i - 1].file) : '') + part,
    ''
  )
  // drive startup up to the first host request. the editor must open the entire
  // factory bank before asking for the current project, even without web audio.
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
    vm.runInContext(text, frame)
  assert.deepEqual(packets, ['ready'])
  assert.equal(typeof frame.KNF.receive, 'function')
}

check()
