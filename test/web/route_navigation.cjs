'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { library } = require('./setup.cjs')
const { Session } = require('../../src/editor/model/session.js')
const { editor } = require('../../src/editor/workspace/context.js')

globalThis.IntersectionObserver = class {}
const { follow, returnDock } = require('../../src/editor/workspace/navigation.js')

function inlay() {
  const s = new Session(library.get('inlay').open().patch)
  const bloom = s.p.mods.find((m) => m.name === 'Bloom')
  const cutoff = s.p.links.find((l) => l.from === bloom.id)
  const attack = s.p.links.find((l) => l.to === bloom.id)
  const v = { aux: 'Strip', follow: {}, focus: cutoff.to, linkScroll: 47 }
  editor.current = { s, v }
  editor.redraw = { dock() {} }

  const opened = []
  function visit({ to, key, from, id }) {
    const back = returnDock({ target: { to, key }, title: key, show: () => opened.push(key) })
    follow({ from }, id, back)
  }
  return { v, cutoff, attack, visit, opened }
}

test('walk from Cutoff through Bloom Attack to Fingers and back one assignment at a time', () => {
  const { v, cutoff, attack, visit, opened } = inlay()
  visit(cutoff)
  v.linkScroll = 82
  visit(attack)
  follow({ from: attack.via })

  v.routeBack.restore()
  assert.equal(v.follow.from, cutoff.from)
  assert.equal(v.linkScroll, 82)
  assert.equal(v.route, cutoff.id)
  v.routeBack.restore()
  assert.equal(v.aux, 'Strip')
  assert.equal(v.linkScroll, 47)
  assert.deepEqual(opened, ['a', 'cut'])
})

test('revisiting a source through the palette does not build a loop of return buttons', () => {
  const { v, cutoff, attack, visit, opened } = inlay()
  visit(cutoff)
  visit(attack)
  follow({ from: cutoff.from })
  visit(attack)
  v.routeBack.restore()
  assert.equal(v.routeBack, null)
  assert.deepEqual(opened, ['a'])
})
