'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { preferences } = require('../../src/editor/workspace/preferences.js')
const { browserPreferences } = require('../../src/host/web/preferences.js')

function windowWith(data) {
  class Storage {
    getItem(key) {
      return this[key] ?? null
    }
    setItem(key, value) {
      this[key] = value
    }
    removeItem(key) {
      delete this[key]
    }
  }
  return {
    localStorage: Object.assign(new Storage(), data),
    addEventListener(event, action) {
      this[event] = action
    }
  }
}

test('Flower Gold is the default and a saved Graphite choice still wins', () => {
  const host = windowWith({})
  const paint = []
  const open = () =>
    preferences(browserPreferences(host), (theme) => paint.push(theme), assert.fail)
  const first = open()
  assert.equal(first.theme, 'flower')
  assert.equal(paint.at(-1), 'flower')
  assert.equal(host.localStorage.getItem('knf.theme'), null)
  first.theme = 'graphite'
  const second = open()
  assert.equal(second.theme, 'graphite')
  assert.equal(paint.at(-1), 'graphite')
  host.localStorage.removeItem('knf.theme')
  host.storage({ key: 'knf.theme' })
  assert.equal(second.theme, 'flower')
  assert.equal(paint.at(-1), 'flower')
})

test('themes and favourites stay outside the sound and update independently', () => {
  const host = windowWith({ 'knf.theme': 'other', theme: 'light', 'knf.star.bell': '1' })
  const paint = []
  const open = () =>
    preferences(browserPreferences(host), (theme) => paint.push(theme), assert.fail)
  const a = open()
  assert.equal(a.theme, 'flower')
  assert.equal(a.starred('bell'), true)
  a.theme = 'plum'
  a.theme = '__proto__'
  assert.equal(a.theme, 'plum')
  a.star('relay', true)
  a.star('bell', false)
  const b = open()
  assert.equal(b.theme, 'plum')
  assert.equal(b.starred('relay'), true)
  assert.equal(b.starred('bell'), false)
  assert.equal(host.localStorage.theme, 'light')
  host.localStorage.setItem('knf.theme', 'light')
  host.storage({ key: 'knf.theme' })
  assert.equal(b.theme, 'light')
  assert.equal(paint.at(-1), 'light')
})

test('storage can be blocked even when loading a local HTML file succeeds', () => {
  const host = {
    get localStorage() {
      throw Error('denied')
    },
    addEventListener() {}
  }
  let warnings = 0
  const changes = []
  const p = preferences(
    browserPreferences(host),
    (t) => changes.push(t),
    () => ++warnings
  )
  assert.equal(p.theme, 'flower')
  p.theme = 'plum'
  p.theme = 'light'
  p.star('bell', true)
  assert.equal(warnings, 1)
  assert.equal(changes.at(-1), 'light')
  assert.equal(p.starred('bell'), true)
})
